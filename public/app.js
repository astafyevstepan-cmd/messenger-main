const THEME_KEY = "messengerThreeToneTheme";
const DEFAULT_THEME = ["#4a9eff", "#6366f1", "#22d3ee"];
const THEME_PRESETS = [
  ["#4a9eff", "#6366f1", "#22d3ee"],
  ["#ff6b9d", "#845ef7", "#ffb86b"],
  ["#22c55e", "#14b8a6", "#60a5fa"],
  ["#f97316", "#ef4444", "#facc15"],
  ["#a855f7", "#ec4899", "#38bdf8"],
  ["#64748b", "#334155", "#94a3b8"],
];

function hexMix(a, b, pct){
  const ah = parseInt(a.slice(1),16), bh = parseInt(b.slice(1),16);
  const ar = ah>>16, ag=(ah>>8)&255, ab=ah&255;
  const br=bh>>16, bg=(bh>>8)&255, bb=bh&255;
  const t=Math.max(0,Math.min(1,pct));
  const r=Math.round(ar+(br-ar)*t), g=Math.round(ag+(bg-ag)*t), bv=Math.round(ab+(bb-ab)*t);
  return "#"+[r,g,bv].map(v=>v.toString(16).padStart(2,"0")).join("");
}

function applyThreeToneTheme(colors, persist=true){
  if(!Array.isArray(colors) || colors.length !== 3) colors = DEFAULT_THEME;
  const [c1,c2,c3] = colors;
  const root=document.documentElement;
  root.style.setProperty("--accent", c1);
  root.style.setProperty("--accent-2", c2);
  root.style.setProperty("--accent-light", c3);
  root.style.setProperty("--accent-grad", `linear-gradient(135deg,${c1} 0%,${c2} 52%,${c3} 100%)`);
  root.style.setProperty("--bubble-out", `linear-gradient(135deg,${c1} 0%,${c2} 70%,${hexMix(c2,c3,.35)} 100%)`);
  root.style.setProperty("--ring", `0 0 0 3px ${c3}55`);
  document.body.style.setProperty("--theme-spark", c3);
  if(persist) localStorage.setItem(THEME_KEY, JSON.stringify(colors));
  const c1i=document.getElementById("themeC1"), c2i=document.getElementById("themeC2"), c3i=document.getElementById("themeC3");
  if(c1i) c1i.value=c1;
  if(c2i) c2i.value=c2;
  if(c3i) c3i.value=c3;
}

function loadThreeToneTheme(){
  try{
    const saved=JSON.parse(localStorage.getItem(THEME_KEY)||"null");
    applyThreeToneTheme(Array.isArray(saved)&&saved.length===3?saved:DEFAULT_THEME,false);
  }catch(e){ applyThreeToneTheme(DEFAULT_THEME,false); }
}

function initThemeControls(){
  const presets=document.getElementById("themePresets");
  if(presets){
    presets.innerHTML="";
    THEME_PRESETS.forEach(colors=>{
      const b=document.createElement("button");
      b.type="button";
      b.className="theme-preset";
      b.style.setProperty("--preset-gradient",`linear-gradient(135deg,${colors[0]},${colors[1]} 52%,${colors[2]})`);
      b.title="Трёхцветная тема";
      b.onclick=()=>applyThreeToneTheme(colors,true);
      presets.appendChild(b);
    });
  }
  const apply=document.getElementById("applyThemeBtn");
  if(apply) apply.onclick=()=>applyThreeToneTheme([
    document.getElementById("themeC1").value,
    document.getElementById("themeC2").value,
    document.getElementById("themeC3").value,
  ],true);
  const reset=document.getElementById("resetThemeBtn");
  if(reset) reset.onclick=()=>applyThreeToneTheme(DEFAULT_THEME,true);
}
loadThreeToneTheme();
initThemeControls();

/* ===================== ВНЕШНИЙ ВИД ЧАТА ===================== */
const APPEARANCE_KEY = "messengerAppearance";
const APPEARANCE_DEFAULTS = { bubble: 1, radius: 1, spacing: 1, background: 0 };
const APPEARANCE_LABELS = {
  bubble: ["Классический", "Пузыри", "Плоский"],
  radius: ["Малый", "Средний", "Большой"],
  spacing: ["Плотно", "Обычно", "Просторно"],
  background: ["Без фона", "Точки", "Сияние"],
};
const APPEARANCE_BUBBLE = ["classic", "bubbles", "flat"];
const APPEARANCE_BG = ["none", "dots", "aurora"];
const APPEARANCE_RADIUS = ["8px", "18px", "26px"];
const APPEARANCE_SPACING = ["3px", "7px", "14px"];
let appearance = Object.assign({}, APPEARANCE_DEFAULTS);
try{
  const saved = JSON.parse(localStorage.getItem(APPEARANCE_KEY) || "{}");
  if(saved && typeof saved === "object") appearance = Object.assign(appearance, saved);
}catch(e){}

function clampAppearance(value){
  return Math.max(0, Math.min(2, parseInt(value, 10) || 0));
}

function applyAppearance(persist){
  const bubble = clampAppearance(appearance.bubble);
  const radius = clampAppearance(appearance.radius);
  const spacing = clampAppearance(appearance.spacing);
  const background = clampAppearance(appearance.background);
  const root = document.documentElement;
  document.body.dataset.bubbleStyle = APPEARANCE_BUBBLE[bubble];
  document.body.dataset.chatBg = APPEARANCE_BG[background];
  root.style.setProperty("--bubble-radius", APPEARANCE_RADIUS[radius]);
  root.style.setProperty("--msg-gap", APPEARANCE_SPACING[spacing]);
  if(persist){
    try{ localStorage.setItem(APPEARANCE_KEY, JSON.stringify(appearance)); }catch(e){}
  }
}

function initAppearanceControls(){
  const bind = (prop, inputId) => {
    const input = document.getElementById(inputId);
    const label = document.getElementById(inputId + "Value");
    if(!input) return;
    input.value = clampAppearance(appearance[prop]);
    const sync = () => {
      appearance[prop] = clampAppearance(input.value);
      if(label) label.textContent = APPEARANCE_LABELS[prop][appearance[prop]];
      applyAppearance(true);
    };
    input.addEventListener("input", sync);
    if(label) label.textContent = APPEARANCE_LABELS[prop][appearance[prop]];
  };
  bind("bubble", "appearanceBubble");
  bind("radius", "appearanceRadius");
  bind("spacing", "appearanceSpacing");
  bind("background", "appearanceBackground");
}

applyAppearance(false);
initAppearanceControls();

/* ===================== ФОНЫ ЧАТОВ ===================== */
const chatBackgrounds = {};
const chatBackgroundLoaded = new Set();

function serverKeyForClientKey(key){
  if(!key) return null;
  if(String(key).startsWith("g:")) return key;
  const id = parseInt(String(key).slice(2), 10);
  if(!currentUser || !id) return null;
  return "u:" + Math.min(currentUser.id, id) + ":" + Math.max(currentUser.id, id);
}

function applyChatBackground(url){
  const el = document.getElementById("messages");
  if(!el) return;
  if(url){
    const safe = String(url).replace(/["\\\n\r]/g, ch => "\\" + ch);
    el.classList.add("has-custom-bg");
    el.style.setProperty("--chat-bg-image", `url("${safe}")`);
  }else{
    el.classList.remove("has-custom-bg");
    el.style.removeProperty("--chat-bg-image");
  }
}

async function loadChatBackground(key, force=false){
  if(!key) return;
  if(!force && chatBackgroundLoaded.has(key)){
    if(activeChatKey === key) applyChatBackground(chatBackgrounds[key] || null);
    return;
  }
  const apiKey = serverKeyForClientKey(key);
  if(!apiKey) return;
  try{
    const settings = await apiFetch(`/api/chats/${encodeURIComponent(apiKey)}/settings`);
    chatBackgrounds[key] = settings.backgroundUrl || null;
    chatBackgroundLoaded.add(key);
    if(activeChatKey === key){
      applyChatBackground(chatBackgrounds[key]);
      if(typeof settings.autoDeleteSeconds === "number") currentAutoDeleteSeconds = settings.autoDeleteSeconds;
    }
    updateChatBackgroundControls(key);
  }catch(e){}
}

function updateChatBackgroundControls(key){
  if(!chatOptionsModal || chatOptionsModal.classList.contains("hidden") || activeChatKey !== key) return;
  const bg = chatBackgrounds[key] || null;
  const preview = document.getElementById("chatBgPreview");
  const title = document.getElementById("chatBgTitle");
  const reset = document.getElementById("chatBgResetBtn");
  if(preview){
    const safe = bg ? String(bg).replace(/["\\\n\r]/g, ch => "\\" + ch) : "";
    preview.classList.toggle("empty", !bg);
    preview.style.backgroundImage = bg ? `url("${safe}")` : "";
    preview.innerHTML = bg ? "" : icon("image");
  }
  if(title) title.textContent = bg ? "Свой фон" : "Стандартный фон";
  if(reset) reset.classList.toggle("hidden", !bg);
}

async function uploadChatBackground(file, key){
  if(!file) return;
  const okType = /^image\/(jpeg|png|gif|webp)$/i.test(file.type) || /\.(jpe?g|png|gif|webp)$/i.test(file.name || "");
  if(!okType){ showToast("Выберите изображение (jpg, png, gif или webp)"); return; }
  if(file.size > 10 * 1024 * 1024){ showToast("Фон больше 10 МБ"); return; }
  const apiKey = serverKeyForClientKey(key);
  if(!apiKey) return;
  const formData = new FormData();
  formData.append("background", file);
  try{
    showToast("Загружаем фон...");
    const result = await apiUpload(`/api/chats/${encodeURIComponent(apiKey)}/background`, formData);
    chatBackgrounds[key] = result.backgroundUrl || null;
    chatBackgroundLoaded.add(key);
    if(activeChatKey === key) applyChatBackground(chatBackgrounds[key]);
    updateChatBackgroundControls(key);
    showToast("Фон чата обновлён");
  }catch(err){
    showToast(err.message);
  }
}

async function resetChatBackground(key){
  const apiKey = serverKeyForClientKey(key);
  if(!apiKey) return;
  try{
    await apiFetch(`/api/chats/${encodeURIComponent(apiKey)}/background`, { method: "DELETE" });
    chatBackgrounds[key] = null;
    chatBackgroundLoaded.add(key);
    if(activeChatKey === key) applyChatBackground(null);
    updateChatBackgroundControls(key);
    showToast("Фон чата сброшен");
  }catch(err){
    showToast(err.message);
  }
}

let currentUser = null;
let socket = null;
let activeChatKey = null;   // "u:<id>" — личный чат, "g:<id>" — группа
let activeChat = null;      // объект активной беседы (пользователь или группа)
let conversations = [];     // объединённый список: личные + группы
let messagesCache = {};     // chatKey -> массив сообщений
let typingTimeout = null;
let pendingAttachment = null; // { file, previewUrl, type, meta }
let pendingFolder = null; // { folder, files }
let voiceDraft = null; // { blob, file, url, duration, peaks }
let replyingTo = null; // сообщение, на которое отвечаем (из messagesCache)
let pinnedMessage = null;
const DRAFTS_KEY = "messengerDrafts";
const drafts = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFTS_KEY) || "{}");
    return saved && typeof saved === "object" ? saved : {};
  } catch (e) {
    return {};
  }
})();
function persistDrafts(){
  try { localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts)); } catch (e) {}
}
function setDraft(key, value){
  if(!key) return;
  if(value && value.trim()) drafts[key] = value;
  else delete drafts[key];
  persistDrafts();
}
let activeForwardMessage = null;
let recording = null;
let recordingChunks = [];
const onlineUsers = new Set(); // id пользователей, которые сейчас в сети

function chatKey(type, id){
  return (type === "group" ? "g:" : "u:") + id;
}
function serverChatKey(){
  if(!activeChat) return null;
  if(activeChat.type === "group") return "g:" + activeChat.id;
  if(!currentUser) return null;
  const a = currentUser.id, b = activeChat.id;
  return "u:" + Math.min(a, b) + ":" + Math.max(a, b);
}
function clientKeyFromServerKey(key){
  if(!key) return null;
  if(String(key).startsWith("g:")) return key;
  const parts = String(key).split(":");
  if(parts.length === 3){
    const a = parseInt(parts[1], 10);
    const b = parseInt(parts[2], 10);
    if(currentUser && a === currentUser.id) return "u:" + b;
    if(currentUser && b === currentUser.id) return "u:" + a;
  }
  return key;
}
function isGroupChat(){
  return !!activeChat && activeChat.type === "group";
}
function isSavedChat(){
  return !!activeChat && !!activeChat.isSaved;
}
function isVoblaChat(){
  return !!activeChat && !!activeChat.isBuiltin;
}
/* WebRTC call state */
let peerConnection = null;
let localStream = null;
let currentCallId = null;
let currentCallPeerId = null;
let isCaller = false;
let isMuted = false;
let pendingIceCandidates = [];
let remoteDescriptionSet = false;
let callCloseTimer = null;
let connectedSoundPlayed = false;
let iceSendEnabled = false;
let outgoingIceQueue = [];

const ICE_SERVERS = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
    // Публичный TURN помогает, когда собеседники за разными NAT/мобильным интернетом
    {
      urls: [
        "turn:openrelay.metered.ca:80",
        "turn:openrelay.metered.ca:443",
        "turn:openrelay.metered.ca:443?transport=tcp",
      ],
      username: "openrelayproject",
      credential: "openrelayproject",
    },
  ],
  iceCandidatePoolSize: 4,
};

const API = "";

/* ===================== SOUNDS & DESKTOP NOTIFICATIONS ===================== */
const SOUND_PREF_KEY = "messengerSoundEnabled";
const NOTIFY_PREF_KEY = "messengerNotificationsEnabled";

let audioCtx = null;
let ringTimer = null;
let ringKind = null;
let callNotification = null;
let lastMessageSoundAt = 0;

function soundEnabled(){
  return localStorage.getItem(SOUND_PREF_KEY) !== "0";
}

function notificationsSupported(){
  return typeof window !== "undefined" && "Notification" in window;
}

function notificationsEnabled(){
  return notificationsSupported() &&
    Notification.permission === "granted" &&
    localStorage.getItem(NOTIFY_PREF_KEY) === "1";
}

function getAudioCtx(){
  if(!audioCtx){
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if(!Ctx) return null;
    try{ audioCtx = new Ctx(); }catch(e){ return null; }
  }
  if(audioCtx.state === "suspended"){
    audioCtx.resume().catch(()=>{});
  }
  return audioCtx;
}

function unlockAudio(){
  const ctx = getAudioCtx();
  if(ctx && ctx.state === "suspended") ctx.resume().catch(()=>{});
}
window.addEventListener("pointerdown", unlockAudio, { passive: true });
window.addEventListener("keydown", unlockAudio);

/* Короткий синтезированный тон — не требует внешних аудиофайлов */
function playTone(freq, duration, opts = {}){
  if(!soundEnabled()) return;
  const ctx = getAudioCtx();
  if(!ctx) return;

  const { type = "sine", volume = 0.07, delay = 0, slideTo = null } = opts;
  const start = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(1, freq), start);
  if(slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), start + duration);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration + 0.03);
}

function playMessageSound(){
  // Не «засыпаем» звуками, если бот или собеседник пишет очередью
  const now = Date.now();
  if(now - lastMessageSoundAt < 500) return;
  lastMessageSoundAt = now;
  playTone(784, 0.11, { volume: 0.06 });
  playTone(1174.66, 0.16, { volume: 0.045, delay: 0.075 });
}

function playMessageSentSound(){
  playTone(620, 0.05, { volume: 0.02, type: "triangle" });
}

function playNotificationSound(){
  playTone(987.77, 0.09, { volume: 0.05 });
  playTone(1318.51, 0.14, { volume: 0.04, delay: 0.08 });
}

function playCallConnectedSound(){
  playTone(659.25, 0.1, { volume: 0.055 });
  playTone(987.77, 0.18, { volume: 0.05, delay: 0.1 });
}

function playCallEndedSound(){
  playTone(523.25, 0.12, { volume: 0.05 });
  playTone(392, 0.22, { volume: 0.045, delay: 0.1, slideTo: 261.63 });
}

function playCallFailedSound(){
  playTone(392, 0.16, { volume: 0.05, type: "square" });
  playTone(311.13, 0.22, { volume: 0.045, type: "square", delay: 0.16 });
}

function startRingtone(kind){
  stopRingtone();
  if(!soundEnabled()) return;
  ringKind = kind;

  const ring = () => {
    if(!soundEnabled()) return;
    if(kind === "incoming"){
      playTone(740, 0.26, { volume: 0.075, type: "triangle" });
      playTone(880, 0.26, { volume: 0.06, type: "triangle", delay: 0.3 });
      playTone(740, 0.26, { volume: 0.075, type: "triangle", delay: 0.6 });
    } else {
      playTone(425, 0.8, { volume: 0.04 });
    }
  };

  ring();
  ringTimer = setInterval(ring, kind === "incoming" ? 2400 : 3200);
}

function stopRingtone(){
  if(ringTimer){
    clearInterval(ringTimer);
    ringTimer = null;
  }
  ringKind = null;
}

async function requestNotificationPermission(){
  if(!notificationsSupported()) return "unsupported";
  if(Notification.permission === "granted") return "granted";
  if(Notification.permission === "denied") return "denied";
  try{
    return await Notification.requestPermission();
  }catch(e){
    return "unsupported";
  }
}

function showDesktopNotification({ title, body, icon, tag, onclick } = {}){
  if(!notificationsEnabled()) return null;
  try{
    const n = new Notification(title || "Messenger", {
      body: body || "",
      icon: icon || "/icon.svg",
      tag,
      silent: true,
      renotify: !!tag,
    });
    n.onclick = () => {
      try{ window.focus(); }catch(e){}
      try{ if(onclick) onclick(); }catch(e){}
      try{ n.close(); }catch(e){}
    };
    setTimeout(() => { try{ n.close(); }catch(e){} }, 15000);
    return n;
  }catch(e){
    return null;
  }
}

function messagePreviewText(m){
  if(!m) return "";
  if(m.deleted || m.deletedForEveryone) return "Сообщение удалено";
  if(m.type === "image") return "Фото" + (m.text ? " · " + m.text : "");
  if(m.type === "video") return "Видео" + (m.text ? " · " + m.text : "");
  if(m.type === "audio") return "Аудио" + (m.text ? " · " + m.text : "");
  if(m.type && m.type !== "text") return "Файл" + (m.text ? " · " + m.text : "");
  return String(m.text || "").slice(0, 160);
}

function notifyNewMessage(msg){
  if(!notificationsEnabled()) return;
  const key = msg.groupId ? chatKey("group", msg.groupId) : chatKey("user", msg.from);
  const conv = conversations.find(c => c.key === key);
  const isGroup = !!msg.groupId;
  const groupName = isGroup ? ((conv && conv.displayName) || "Групповой чат") : "";
  const senderName = msg.fromName || (conv && conv.displayName) || "Новое сообщение";
  const title = isGroup ? groupName : senderName;
  const body = (isGroup && msg.fromName ? msg.fromName + ": " : "") + messagePreviewText(msg);
  const icon = (conv && conv.avatarUrl) || msg.fromAvatar || "/icon.svg";

  showDesktopNotification({
    title,
    body,
    icon,
    tag: "chat:" + key,
    onclick: () => openChatByKey(key),
  });
}

async function openChatByKey(key){
  let conv = conversations.find(c => c.key === key);
  if(!conv){
    await loadConversations();
    conv = conversations.find(c => c.key === key);
  }
  if(conv) openChat(conv);
}

function updateTitleUnread(){
  if(!currentUser){
    document.title = "Messenger";
    return;
  }
  const total = conversations.reduce((sum, c) => sum + (Number(c.unread) || 0), 0);
  document.title = total > 0 ? `(${total}) Messenger` : "Messenger";
}

/* ===================== ICONS ===================== */
const ICONS = {
  arrowLeft: `<path d="M19 12H5M12 19l-7-7 7-7"/>`,
  users: `<path d="M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>`,
  info: `<circle cx="12" cy="12" r="9"/><path d="M12 16v-4.5M12 8h.01"/>`,
  phone: `<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.08 4.18 2 2 0 0 1 4.06 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>`,
  video: `<path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2"/>`,
  paperclip: `<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>`,
  send: `<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/>`,
  reply: `<path d="M9 17l-5-5 5-5"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>`,
  edit: `<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>`,
  trash: `<path d="M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>`,
  x: `<path d="M18 6L6 18M6 6l12 12"/>`,
  check: `<path d="M20 6L9 17l-5-5"/>`,
  eye: `<path d="M1.5 12S5.5 4.5 12 4.5 22.5 12 22.5 12 18.5 19.5 12 19.5 1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3"/>`,
  eyeOff: `<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><path d="M1 1l22 22"/>`,
  mic: `<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8"/>`,
  micOff: `<path d="M1 1l22 22"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12v-2M19 10v2a7 7 0 0 1-.11 1.23M12 19v4M8 23h8"/>`,
  monitor: `<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>`,
  smartphone: `<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/>`,
  tablet: `<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M12 18h.01"/>`,
  message: `<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>`,
  file: `<path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M13 2v7h7"/>`,
  terminal: `<path d="M4 17l6-6-6-6"/><path d="M12 19h8"/>`,
  ban: `<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>`,
  search: `<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/>`,
  pin: `<path d="M9 4h6l-1 5 3 3v1.5H7V12l3-3z"/><path d="M12 13.5V20"/>`,
  forward: `<path d="M14 6l6 6-6 6"/><path d="M20 12H9a5 5 0 0 0-5 5"/>`,
  poll: `<path d="M5 20V10M12 20V4M19 20v-7"/>`,
  more: `<circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/>`,
  checkDouble: `<path d="M1.5 12.5 6 17 15.5 7M10.5 15.5 12 17 21.5 7"/>`,
  heart: `<path d="M12 20.5S3.5 15 3.5 8.8A4.8 4.8 0 0 1 12 5.7a4.8 4.8 0 0 1 8.5 3.1c0 6.2-8.5 11.7-8.5 11.7z"/>`,
  thumb: `<path d="M7 10v10H4a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1h3z"/><path d="M7 10l4-7a2 2 0 0 1 2 2v4h4.5a2 2 0 0 1 2 2.4l-1.2 6A2 2 0 0 1 16.3 20H7"/>`,
  laugh: `<circle cx="12" cy="12" r="9"/><path d="M7.5 14.5c1 1.8 2.5 2.7 4.5 2.7s3.5-.9 4.5-2.7z"/><path d="M8 9.5h.01M16 9.5h.01"/>`,
  wow: `<circle cx="12" cy="12" r="9"/><circle cx="9" cy="10" r=".8" fill="currentColor" stroke="none"/><circle cx="15" cy="10" r=".8" fill="currentColor" stroke="none"/><ellipse cx="12" cy="15" rx="2" ry="2.5"/>`,
  sad: `<circle cx="12" cy="12" r="9"/><path d="M7 16c1-1.5 2.6-2.3 5-2.3s4 .8 5 2.3"/><path d="M8 9.5h.01M16 9.5h.01"/>`,
  fire: `<path d="M12 21c4 0 6.5-2.5 6.5-6 0-2.6-1.6-4.7-3.2-6.4-.8 1.6-1.9 2.5-3 2.8.4-3-1.2-5.3-3-6.9.2 2.8-1.8 4.5-3.2 6.6A7 7 0 0 0 4.5 15c0 3.5 3 6 7.5 6z"/><path d="M12 21c-1.8 0-3-1.3-3-3 0-1.4.8-2.5 1.7-3.5.3 1 1 1.7 1.8 2 .1-1.4 1-2.6 1.8-3.4.2 1.3.7 2.2 1.3 3 .3.5.4 1.3.4 1.9 0 1.7-1.2 3-3 3z"/>`,
  copy: `<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>`,
  clock: `<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`,
  archive: `<rect x="2" y="4" width="20" height="5" rx="1"/><path d="M4 9v10a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9M10 13h4"/>`,
  bell: `<path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>`,
  bellOff: `<path d="M18 8a6 6 0 0 0-9.3-5M6 9c0 7-3 8-3 8h14M3 3l18 18"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>`,
  restore: `<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>`,
  palette: `<circle cx="12" cy="12" r="9"/><circle cx="8" cy="9" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="7" r="1.2" fill="currentColor" stroke="none"/><circle cx="16" cy="9" r="1.2" fill="currentColor" stroke="none"/><path d="M12 21a3 3 0 0 1 0-6h1a2 2 0 0 0 0-4"/>`,
  at: `<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.9 7.9"/>`,
  image: `<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>`,
  upload: `<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>`,
};

function icon(name, cls){
  const body = ICONS[name];
  if(!body) return "";
  return `<svg class="ic${cls ? " " + cls : ""}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

const REACTIONS = [
  { key: "like", icon: "thumb", label: "Нравится" },
  { key: "love", icon: "heart", label: "Любовь" },
  { key: "laugh", icon: "laugh", label: "Смешно" },
  { key: "wow", icon: "wow", label: "Удивление" },
  { key: "sad", icon: "sad", label: "Грустно" },
  { key: "fire", icon: "fire", label: "Огонь" },
];

function reactionIcon(key){
  const item = REACTIONS.find(r => r.key === key);
  return item ? icon(item.icon) : "";
}

const CHAT_PREFS_KEY = "messengerChatPrefs";
let chatPrefs = { pinned: [], muted: [], archived: [], notify: {} };
try{
  const saved = JSON.parse(localStorage.getItem(CHAT_PREFS_KEY) || "{}");
  chatPrefs = {
    pinned: Array.isArray(saved.pinned) ? saved.pinned : [],
    muted: Array.isArray(saved.muted) ? saved.muted : [],
    archived: Array.isArray(saved.archived) ? saved.archived : [],
    notify: saved.notify && typeof saved.notify === "object" ? saved.notify : {},
  };
}catch(e){}

const NOTIFY_MODES = ["all", "mentions", "none"];
function saveChatPrefs(){
  localStorage.setItem(CHAT_PREFS_KEY, JSON.stringify(chatPrefs));
}
function chatNotifyMode(key){
  const mode = chatPrefs.notify[key];
  if(NOTIFY_MODES.includes(mode)) return mode;
  return chatPrefs.muted.includes(key) ? "none" : "all";
}
function notifyModeLabel(mode){
  return mode === "none" ? "Выключены" : mode === "mentions" ? "Только упоминания" : "Все сообщения";
}
function cycleChatNotify(key){
  const next = NOTIFY_MODES[(NOTIFY_MODES.indexOf(chatNotifyMode(key)) + 1) % NOTIFY_MODES.length];
  chatPrefs.notify[key] = next;
  chatPrefs.muted = chatPrefs.muted.filter(k => k !== key);
  if(next === "none") chatPrefs.muted.push(key);
  saveChatPrefs();
  renderChatList();
  return next;
}
function isChatPinned(key){ return chatPrefs.pinned.includes(key); }
function isChatMuted(key){ return chatNotifyMode(key) === "none"; }
function isChatArchived(key){ return chatPrefs.archived.includes(key); }
function toggleChatArchive(key){
  const list = chatPrefs.archived;
  const index = list.indexOf(key);
  if(index === -1) list.push(key); else list.splice(index, 1);
  saveChatPrefs();
  renderChatList();
  return index === -1;
}
function toggleChatPref(kind, key){
  const list = chatPrefs[kind];
  const index = list.indexOf(key);
  if(index === -1) list.push(key); else list.splice(index, 1);
  saveChatPrefs();
  renderChatList();
}

let toastTimer = null;
function showToast(text){
  let el = document.getElementById("toast");
  if(!el){
    el = document.createElement("div");
    el.id = "toast";
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=> el.classList.remove("visible"), 2600);
}

/* ===================== HELPERS ===================== */
function initials(name){
  return name.split(" ").map(w=>w[0]).slice(0,2).join("").toUpperCase();
}
function escapeHtml(str){
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}
function fmtTime(ts){
  const d = new Date(ts);
  return d.getHours().toString().padStart(2,"0")+":"+d.getMinutes().toString().padStart(2,"0");
}
function fmtDay(ts){
  const d = new Date(ts);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if(day === today) return "Сегодня";
  if(day === today - 86400000) return "Вчера";
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
}
function formatMessageText(text){
  let html = escapeHtml(String(text || ""));
  html = html.replace(/(https?:\/\/[^\s<]+)/g, url =>
    `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
  html = html.replace(/\*\*([\s\S]+?)\*\*/g, "<b>$1</b>");
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  html = html.replace(/__([\s\S]+?)__/g, "<i>$1</i>");
  html = html.replace(/\|\|([\s\S]+?)\|\|/g, '<span class="spoiler" onclick="this.classList.toggle(\'open\')">$1</span>');
  html = html.replace(/(^|[\s(])(@[A-Za-z0-9_]{3,20})/g, '$1<span class="mention">$2</span>');
  return html;
}
function autoGrowInput(el){
  if(!el) return;
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 132) + "px";
}
function getToken(){
  return localStorage.getItem("token");
}

async function apiFetch(url, opts={}){
  opts.headers = Object.assign({"Content-Type":"application/json"}, opts.headers || {});
  const token = getToken();
  if(token) opts.headers["Authorization"] = "Bearer " + token;
  opts.credentials = "include";
  const res = await fetch(API+url, opts);
  const data = await res.json().catch(()=>({}));
  if(!res.ok){
    const message = data.error || "Ошибка запроса";
    // Сеанс завершён (например, с другого устройства) — возвращаем на экран входа.
    // Обычную ошибку «неверный пароль» сюда не относим, чтобы не выкидывать из аккаунта.
    const sessionEnded = /сеанс\s+заверш|не\s+авторизован|неверный\s+токен|аккаунт\s+не\s+найден/i.test(message);
    if(res.status === 401 && getToken() && sessionEnded && !url.startsWith("/api/login") && !url.startsWith("/api/register")){
      resetToAuthScreen(message);
    }
    throw new Error(message);
  }
  return data;
}

async function apiUpload(url, formData){
  const token = getToken();
  const headers = {};
  if(token) headers["Authorization"] = "Bearer " + token;
  const res = await fetch(API+url, { method: "POST", body: formData, headers, credentials: "include" });
  const data = await res.json().catch(()=>({}));
  if(!res.ok) throw new Error(data.error || "Ошибка загрузки");
  return data;
}

function avatarHtml(user, size){
  // user: {displayName, color, avatarUrl}
  if(user.avatarUrl){
    return `<img src="${user.avatarUrl}" alt="">`;
  }
  return initials(user.displayName || "");
}

function setAvatarBg(el, user){
  if(user.avatarUrl){
    el.style.background = "";
    el.innerHTML = `<img src="${user.avatarUrl}" alt="">`;
  } else {
    el.style.background = user.color || "#888";
    el.textContent = initials(user.displayName || "");
  }
}

/* ===================== AUTH UI ===================== */
const authScreen = document.getElementById("authScreen");
const appEl = document.getElementById("app");
const tabLogin = document.getElementById("tabLogin");
const tabRegister = document.getElementById("tabRegister");
const loginForm = document.getElementById("loginForm");
const registerForm = document.getElementById("registerForm");
const forgotForm = document.getElementById("forgotForm");

tabLogin.onclick = () => {
  tabLogin.classList.add("active"); tabRegister.classList.remove("active");
  loginForm.classList.remove("hidden"); registerForm.classList.add("hidden"); forgotForm.classList.add("hidden");
};
tabRegister.onclick = () => {
  tabRegister.classList.add("active"); tabLogin.classList.remove("active");
  registerForm.classList.remove("hidden"); loginForm.classList.add("hidden"); forgotForm.classList.add("hidden");
};

document.getElementById("forgotPasswordLink").onclick = () => {
  loginForm.classList.add("hidden"); registerForm.classList.add("hidden"); forgotForm.classList.remove("hidden");
};
document.getElementById("backToLoginLink").onclick = () => {
  forgotForm.classList.add("hidden"); loginForm.classList.remove("hidden");
  tabLogin.classList.add("active"); tabRegister.classList.remove("active");
};

loginForm.addEventListener("submit", async e=>{
  e.preventDefault();
  const username = document.getElementById("loginUsername").value.trim();
  const password = document.getElementById("loginPassword").value;
  const errEl = document.getElementById("loginError");
  errEl.textContent = "";
  try{
    const data = await apiFetch("/api/login", { method:"POST", body: JSON.stringify({username, password}) });
    localStorage.setItem("token", data.token);
    startApp(data.user);
  }catch(err){
    errEl.textContent = err.message;
  }
});

registerForm.addEventListener("submit", async e=>{
  e.preventDefault();
  const displayName = document.getElementById("regDisplayName").value.trim();
  const username = document.getElementById("regUsername").value.trim();
  const email = document.getElementById("regEmail").value.trim();
  const password = document.getElementById("regPassword").value;
  const errEl = document.getElementById("registerError");
  errEl.textContent = "";
  try{
    const data = await apiFetch("/api/register", { method:"POST", body: JSON.stringify({username, password, displayName, email: email || undefined}) });
    localStorage.setItem("token", data.token);
    startApp(data.user);
  }catch(err){
    errEl.textContent = err.message;
  }
});

forgotForm.addEventListener("submit", async e=>{
  e.preventDefault();
  const email = document.getElementById("forgotEmail").value.trim();
  const errEl = document.getElementById("forgotError");
  const successEl = document.getElementById("forgotSuccess");
  errEl.textContent = "";
  successEl.textContent = "";
  try{
    const data = await apiFetch("/api/forgot-password", { method:"POST", body: JSON.stringify({email}) });
    successEl.textContent = data.message || "Если такой email зарегистрирован, на него отправлена ссылка";
  }catch(err){
    errEl.textContent = err.message;
  }
});

/* Показ/скрытие пароля во всех полях с кнопкой-«глазом» */
document.querySelectorAll(".password-toggle").forEach(btn => {
  btn.addEventListener("click", () => {
    const input = document.getElementById(btn.dataset.togglePassword);
    if(!input) return;
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    btn.innerHTML = show ? icon("eyeOff") : icon("eye");
    btn.classList.toggle("revealed", show);
    btn.setAttribute("aria-label", show ? "Скрыть пароль" : "Показать пароль");
    btn.setAttribute("aria-pressed", show ? "true" : "false");
  });

  // После сброса формы пароль снова скрыт
  const form = btn.closest("form");
  if(form){
    form.addEventListener("reset", () => {
      const input = document.getElementById(btn.dataset.togglePassword);
      if(!input) return;
      input.type = "password";
      btn.innerHTML = icon("eye");
      btn.classList.remove("revealed");
      btn.setAttribute("aria-label", "Показать пароль");
      btn.setAttribute("aria-pressed", "false");
    });
  }
});

document.getElementById("logoutBtn").onclick = async () => {
  try{ await apiFetch("/api/logout", {method:"POST"}); }catch(e){}
  resetToAuthScreen();
};

/* Возврат на экран входа (выход, завершённый сеанс и т.п.) */
function resetToAuthScreen(message){
  localStorage.removeItem("token");
  localStorage.removeItem("adminToken");
  localStorage.removeItem("adminName");
  document.body.classList.remove("impersonating");
  stopRingtone();
  closeCallUI();
  document.title = "Messenger";
  if(socket){ try{ socket.disconnect(); }catch(e){} }
  currentUser = null;
  activeChatKey = null;
  activeChat = null;
  messagesCache = {};
  conversations = [];
  onlineUsers.clear();

  ["settingsModal","adminModal","impersonationBar"].forEach(id => {
    const el = document.getElementById(id);
    if(el) el.classList.add("hidden");
  });

  appEl.classList.add("hidden");
  authScreen.classList.remove("hidden");
  if(message){
    const errEl = document.getElementById("loginError");
    if(errEl) errEl.textContent = message;
  }
}

/* ===================== APP START ===================== */
async function tryAutoLogin(){
  const token = getToken();
  if(!token) return;
  try{
    const user = await apiFetch("/api/me");
    startApp(user);
  }catch(e){
    localStorage.removeItem("token");
  }
}

function startApp(user){
  currentUser = user;
  authScreen.classList.add("hidden");
  appEl.classList.remove("hidden");

  // При обычном входе (не через режим администратора) чистим старые маркеры
  if(!user.impersonatedBy){
    localStorage.removeItem("adminToken");
    localStorage.removeItem("adminName");
  }

  setAvatarBg(document.getElementById("myAvatar"), user);
  document.getElementById("myName").textContent = user.displayName;

  const adminBtn = document.getElementById("adminBtn");
  if(adminBtn) adminBtn.classList.toggle("hidden", !user.isAdmin);

  updateImpersonationBar(user);

  connectSocket();
  loadConversations();
}

/* Плашка «вы вошли в чужой аккаунт» — показываем, если сохранена админская сессия */
function updateImpersonationBar(user){
  const bar = document.getElementById("impersonationBar");
  if(!bar) return;
  const impersonating = !!localStorage.getItem("adminToken");
  document.body.classList.toggle("impersonating", impersonating);
  bar.classList.toggle("hidden", !impersonating);
  if(impersonating){
    const nameEl = document.getElementById("impersonationName");
    if(nameEl) nameEl.textContent = user.displayName || user.username || "";
  }
}

/* ===================== SOCKET.IO ===================== */
// Боты могут выдавать десятки строк в секунду — не дёргаем сервер и не
// перерисовываем чат на каждую строку, а обновляем интерфейс пакетно.
let botReloadTimer = null;
let botRenderTimer = null;
const pendingBotRenderKeys = new Set();

function scheduleBotConversationsReload(){
  if(botReloadTimer) return;
  botReloadTimer = setTimeout(()=>{
    botReloadTimer = null;
    loadConversations();
  }, 500);
}

function scheduleBotRender(key){
  pendingBotRenderKeys.add(key);
  if(botRenderTimer) return;
  botRenderTimer = setTimeout(()=>{
    botRenderTimer = null;
    const keys = [...pendingBotRenderKeys];
    pendingBotRenderKeys.clear();
    keys.forEach(k => { if(activeChatKey === k) renderMessages(k); });
  }, 100);
}

function connectSocket(){
  socket = io({ auth: { token: getToken() } });

  socket.on("session_revoked", () => {
    resetToAuthScreen("Сеанс завершён на другом устройстве. Войдите снова.");
  });

  socket.on("account_deleted", () => {
    resetToAuthScreen("Аккаунт удалён администратором.");
  });

  socket.on("new_message", async msg => {
    const key = msg.groupId
      ? chatKey("group", msg.groupId)
      : chatKey("user", msg.from === currentUser.id ? msg.to : msg.from);
    if(!messagesCache[key]) messagesCache[key] = [];
    if(!messagesCache[key].some(m => m.id === msg.id)){
      messagesCache[key].push(msg);
    }

    const isIncoming = msg.from !== currentUser.id;

    if(activeChatKey === key){
      if(msg.isBot) scheduleBotRender(key);
      else renderMessages(key);
      // Чат открыт и виден — сразу отмечаем прочитанным
      if(isIncoming && !document.hidden){
        if(msg.groupId) socket.emit("mark_group_read", { groupId: msg.groupId });
        else socket.emit("mark_read", { from: msg.from });
        const opened = conversations.find(c => c.key === key);
        if(opened) opened.unread = 0;
        updateTitleUnread();
      }
    }
    if(msg.isBot) scheduleBotConversationsReload();
    else loadConversations();

    if(isIncoming){
      const mode = chatNotifyMode(key);
      const haystack = String(msg.text || "").toLowerCase();
      const mentionTags = [currentUser && currentUser.username, currentUser && currentUser.displayName]
        .filter(Boolean)
        .map(tag => String(tag).toLowerCase());
      const mention = mentionTags.some(tag => haystack.includes("@" + tag) || haystack.includes(tag));
      const shouldAlert = mode === "all" || (mode === "mentions" && mention);
      if(shouldAlert) playMessageSound();
      // У ботов могут быть сотни строк вывода — рабочий стол не спамим
      if(shouldAlert && !msg.isBot && (document.hidden || activeChatKey !== key)) notifyNewMessage(msg);
    }
  });

  socket.on("message_edited", ({id, text}) => {
    for(const key in messagesCache){
      const m = messagesCache[key].find(m => m.id === id);
      if(m){ m.text = text; m.edited = true; break; }
    }
    if(activeChatKey) renderMessages(activeChatKey);
    loadConversations();
  });

  socket.on("message_deleted", ({id, mode}) => {
    for(const key in messagesCache){
      const idx = messagesCache[key].findIndex(m => m.id === id);
      if(idx !== -1){
        if(mode === "everyone"){
          messagesCache[key][idx].deleted = true;
          messagesCache[key][idx].text = "Сообщение удалено";
          if(messagesCache[key][idx].replyTo && messagesCache[key][idx].replyTo.id === id){
            messagesCache[key][idx].replyTo.deleted = true;
            messagesCache[key][idx].replyTo.text = "Сообщение удалено";
            messagesCache[key][idx].replyTo.mediaUrl = null;
          }
        } else {
          messagesCache[key].splice(idx, 1);
        }
        break;
      }
    }
    // Обновляем превью ответов, ссылающихся на удалённое сообщение
    for(const key in messagesCache){
      messagesCache[key].forEach(m => {
        if(m.replyTo && m.replyTo.id === id && mode === "everyone"){
          m.replyTo.deleted = true;
          m.replyTo.text = "Сообщение удалено";
          m.replyTo.mediaUrl = null;
        }
      });
    }
    if(activeChatKey) renderMessages(activeChatKey);
    loadConversations();
  });

  socket.on("messages_expired", ({ chatKey: key, ids }) => {
    if(!key || !Array.isArray(ids)) return;
    const clientKey = clientKeyFromServerKey(key);
    if(messagesCache[clientKey]){
      messagesCache[clientKey] = messagesCache[clientKey].filter(m => !ids.includes(m.id));
    }
    if(activeChatKey === clientKey) renderMessages(clientKey);
    loadConversations();
  });

  socket.on("message_restored", ({ message }) => {
    if(!message || !message.id) return;
    const key = message.groupId
      ? chatKey("group", message.groupId)
      : chatKey("user", message.from === currentUser.id ? message.to : message.from);
    if(!messagesCache[key]) messagesCache[key] = [];
    const index = messagesCache[key].findIndex(m => m.id === message.id);
    if(index === -1) messagesCache[key].push(message);
    else messagesCache[key][index] = message;
    if(activeChatKey === key) renderMessages(key);
    loadConversations();
  });

  socket.on("trash_changed", () => {
    if(chatListTab === "trash") renderTrashList();
  });

  socket.on("scheduled_changed", () => {
    refreshChatOptionsScheduled();
  });

  socket.on("chat_settings_changed", ({ chatKey: key, autoDeleteSeconds }) => {
    if(activeChatKey === clientKeyFromServerKey(key)) currentAutoDeleteSeconds = autoDeleteSeconds || 0;
  });

  socket.on("chat_background_changed", ({ chatKey: key, backgroundUrl }) => {
    const clientKey = clientKeyFromServerKey(key);
    if(!clientKey) return;
    chatBackgrounds[clientKey] = backgroundUrl || null;
    chatBackgroundLoaded.add(clientKey);
    if(activeChatKey === clientKey) applyChatBackground(chatBackgrounds[clientKey]);
    updateChatBackgroundControls(clientKey);
  });

  socket.on("message_updated", msg => {
    if(!msg || !msg.id) return;
    for(const key in messagesCache){
      const index = messagesCache[key].findIndex(m => m.id === msg.id);
      if(index !== -1){
        messagesCache[key][index] = msg;
        break;
      }
    }
    if(activeChatKey) renderMessages(activeChatKey);
  });

  socket.on("messages_read", ({ by }) => {
    if(!by) return;
    const key = chatKey("user", by);
    const list = messagesCache[key];
    if(!list) return;
    list.forEach(m => {
      if(m.from === currentUser.id) m.read = true;
    });
    if(activeChatKey === key) renderMessages(key);
  });

  socket.on("pin_changed", payload => {
    if(!activeChat || !payload) return;
    const isThisChat = payload.groupId
      ? (activeChat.type === "group" && payload.groupId === activeChat.id)
      : (activeChat.type === "user" && Array.isArray(payload.userIds) && payload.userIds.includes(activeChat.id));
    if(isThisChat) loadPinnedMessage();
  });

  socket.on("toast", ({ text }) => {
    if(text) showToast(text);
  });

  socket.on("error_message", ({ error }) => {
    if(error) alert(error);
  });

  socket.on("presence", ({userId, online}) => {
    if(online) onlineUsers.add(userId); else onlineUsers.delete(userId);
    const conv = conversations.find(c=>c.type === "user" && c.id===userId);
    if(conv){ conv.online = online; if(!searchMode) renderChatList(); }
    if(activeChatKey === chatKey("user", userId)){
      updateHeaderStatus(online);
    }
  });

  socket.on("typing", ({from, fromName, groupId}) => {
    const key = groupId ? chatKey("group", groupId) : chatKey("user", from);
    if(activeChatKey !== key || from === currentUser.id) return;
    const el = document.getElementById("typingIndicator");
    if(!el) return;
    const conv = conversations.find(c=>c.key === key);
    const who = fromName || (conv ? conv.displayName : "") || (groupId ? "Участник" : "Собеседник");
    el.textContent = who + " печатает...";
    el.style.opacity = 1;
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(()=>{ el.style.opacity = 0; }, 2000);
  });

  socket.on("groups_changed", () => {
    loadConversations();
    if(isGroupChat()) refreshActiveGroup();
  });

  socket.on("group_removed", ({groupId}) => {
    if(activeChatKey === chatKey("group", groupId)) closeChatView();
    loadConversations();
  });

  socket.on("group_deleted", ({groupId}) => {
    if(activeChatKey === chatKey("group", groupId)) closeChatView();
    loadConversations();
  });

  /* -------- WebRTC signaling -------- */
  socket.on("call_incoming", handleIncomingCall);
  socket.on("call_answered", handleCallAnswered);
  socket.on("call_ice_candidate", handleRemoteIceCandidate);
  socket.on("call_rejected", handleCallRejected);
  socket.on("call_ended", handleCallEnded);
  socket.on("call_failed", handleCallFailed);
  socket.on("call_busy", handleCallBusy);
  socket.on("call_timeout", handleCallTimeout);
  socket.on("call_cancelled", handleCallCancelled);
}

/* ===================== CONVERSATIONS / CHAT LIST ===================== */
const chatListEl = document.getElementById("chatList");
const searchInput = document.getElementById("searchInput");
let searchMode = false;
let chatListTab = "all"; // all | archive | trash
const sidebarTabsEl = document.getElementById("sidebarTabs");

function setChatListTab(tab){
  clearTimeout(searchDebounce);
  chatListTab = tab || "all";
  searchMode = false;
  searchInput.value = "";
  if(sidebarTabsEl){
    sidebarTabsEl.querySelectorAll(".sidebar-tab").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.tab === chatListTab);
    });
  }
  if(chatListTab === "trash") renderTrashList();
  else renderChatList();
}

if(sidebarTabsEl){
  sidebarTabsEl.querySelectorAll(".sidebar-tab").forEach(btn => {
    btn.onclick = () => setChatListTab(btn.dataset.tab);
  });
}

async function loadConversations(){
  try{
    const [users, groups] = await Promise.all([
      apiFetch("/api/conversations"),
      apiFetch("/api/groups").catch(()=>[])
    ]);

    const userConvs = users.map(u => Object.assign({}, u, {
      type: "user",
      key: chatKey("user", u.id),
      online: onlineUsers.has(u.id),
    }));
    const groupConvs = groups.map(g => Object.assign({}, g, {
      type: "group",
      key: chatKey("group", g.id),
    }));

    conversations = userConvs.concat(groupConvs).sort((a,b)=>
      (Number(isChatPinned(b.key)) - Number(isChatPinned(a.key))) || ((b.lastTime||0)-(a.lastTime||0))
    );

    // Синхронизируем активную беседу с обновлёнными данными (имя, аватар, участники)
    if(activeChatKey){
      const updated = conversations.find(c=>c.key === activeChatKey);
      if(updated){
        const extra = {};
        if(activeChat && activeChat.members) extra.members = activeChat.members;
        if(activeChat && typeof activeChat.isOwner === "boolean") extra.isOwner = activeChat.isOwner;
        activeChat = Object.assign({}, updated, extra);
      }
    }

    if(!searchMode) renderChatList();
    updateTitleUnread();
  }catch(e){ console.error(e); }
}

function closeChatView(){
  activeChatKey = null;
  activeChat = null;
  replyingTo = null;
  pendingAttachment = null;
  const infoModal = document.getElementById("groupInfoModal");
  if(infoModal) infoModal.classList.add("hidden");
  const addModal = document.getElementById("addMembersModal");
  if(addModal) addModal.classList.add("hidden");
  chatWindowEl.innerHTML = `
    <div class="empty-state">
      <div class="icon">${icon("message")}</div>
      <div>Выберите чат, найдите пользователя, создайте группу или бота, чтобы начать общение</div>
    </div>`;
}

async function refreshActiveGroup(){
  if(!isGroupChat()) return;
  try{
    const info = await apiFetch("/api/groups/"+activeChat.id);
    activeChat = Object.assign({}, activeChat, info, {
      type: "group",
      key: chatKey("group", activeChat.id),
    });
    updateGroupHeader();
    const modal = document.getElementById("groupInfoModal");
    if(modal && !modal.classList.contains("hidden")) renderGroupInfo();
  }catch(e){ console.error(e); }
}

function renderChatList(){
  if(chatListTab === "trash") return;
  searchMode = false;
  chatListEl.innerHTML = "";
  const archivedTab = chatListTab === "archive";
  const source = conversations.filter(c => archivedTab ? isChatArchived(c.key) : !isChatArchived(c.key));
  if(source.length === 0){
    chatListEl.innerHTML = archivedTab
      ? `<div class="chat-list-empty">В архиве пока нет чатов. Откройте настройки чата и выберите «В архив».</div>`
      : `<div class="chat-list-empty">У вас пока нет чатов. Найдите пользователя через поиск выше или создайте группу</div>`;
    return;
  }
  source.forEach(c=>{
    const item = document.createElement("div");
    item.className = "chat-item" + (activeChatKey===c.key ? " active":"");
    item.onclick = () => openChat(c);

    const avatarDiv = document.createElement("div");
    avatarDiv.className = "avatar";
    setAvatarBg(avatarDiv, c);
    if(c.type === "user" && c.online && !c.isBot){
      const dot = document.createElement("span");
      dot.className = "status-dot";
      avatarDiv.appendChild(dot);
    }
    if(c.type === "group"){
      const badge = document.createElement("span");
      badge.className = "group-badge";
      badge.innerHTML = icon("users");
      badge.title = "Группа";
      avatarDiv.appendChild(badge);
    }
    if(c.isBot){
      const badge = document.createElement("span");
      badge.className = "bot-badge";
      badge.innerHTML = icon("terminal");
      badge.title = "Бот";
      avatarDiv.appendChild(badge);
    }

    const infoDiv = document.createElement("div");
    infoDiv.className = "chat-info";
    const notify = chatNotifyMode(c.key);
    infoDiv.innerHTML = `
      <div class="row1">
        <span class="name">${isChatPinned(c.key) ? `<span class="chat-pin">${icon("pin")}</span>` : ""}${notify === "none" ? `<span class="chat-pin chat-mute-icon">${icon("bellOff")}</span>` : ""}${escapeHtml(c.displayName)}</span>
        <span class="time">${c.lastTime ? fmtTime(c.lastTime) : ""}</span>
      </div>
      <div class="row2">
        <span class="last-msg">${c.lastText ? escapeHtml(c.lastText) : ""}</span>
        ${c.unread && c.key !== activeChatKey ? `<span class="unread-badge${isChatMuted(c.key) ? " muted" : ""}">${c.unread}</span>` : ""}
      </div>
    `;

    item.appendChild(avatarDiv);
    item.appendChild(infoDiv);
    chatListEl.appendChild(item);
  });
}

function pluralMessages(n){
  const mod10 = n % 10;
  const mod100 = n % 100;
  if(mod10 === 1 && mod100 !== 11) return "сообщение";
  if(mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return "сообщения";
  return "сообщений";
}

async function renderTrashList(){
  searchMode = false;
  chatListEl.innerHTML = `<div class="chat-list-empty">Загрузка корзины...</div>`;
  try{
    const items = await apiFetch("/api/trash");
    if(chatListTab !== "trash") return;
    if(!items.length){
      chatListEl.innerHTML = `<div class="chat-list-empty">Корзина пуста. Удалённые сообщения хранятся здесь, пока вы не восстановите их или не удалите навсегда.</div>`;
      return;
    }
    const head = document.createElement("div");
    head.className = "trash-head";
    head.innerHTML = `<span>${items.length} ${pluralMessages(items.length)}</span><button type="button" class="trash-clear">Очистить</button>`;
    head.querySelector(".trash-clear").onclick = async () => {
      if(!confirm("Удалить все сообщения из корзины навсегда?")) return;
      try{
        await apiFetch("/api/trash", { method: "DELETE" });
        renderTrashList();
      }catch(err){ showToast(err.message); }
    };
    chatListEl.appendChild(head);

    items.forEach(item => {
      const msg = item.message || {};
      const el = document.createElement("div");
      el.className = "trash-item";
      const title = msg.chatTitle || item.chatKey || "Чат";
      const preview = msg.type && msg.type !== "text" ? (msg.mediaName || "Вложение") : (msg.text || "Без текста");
      el.innerHTML = `
        <div class="trash-item-top">
          <span class="trash-item-chat">${escapeHtml(title)}</span>
          <span class="trash-item-time">${fmtTime(item.createdAt)}</span>
        </div>
        <div class="trash-item-text">${escapeHtml(preview)}</div>
        <div class="trash-item-foot">
          <span class="trash-item-scope">${item.scope === "everyone" ? "Удалено у всех" : "Удалено у вас"}</span>
          <span class="trash-item-actions">
            <button type="button" class="trash-action" data-action="restore" title="Восстановить" aria-label="Восстановить">${icon("restore")}</button>
            <button type="button" class="trash-action danger" data-action="purge" title="Удалить навсегда" aria-label="Удалить навсегда">${icon("trash")}</button>
          </span>
        </div>`;

      el.querySelector('[data-action="restore"]').onclick = async e => {
        e.stopPropagation();
        try{
          const res = await apiFetch(`/api/trash/${item.id}/restore`, { method: "POST" });
          showToast("Сообщение восстановлено");
          if(res.chatKey && res.message){
            const clientKey = clientKeyFromServerKey(res.chatKey);
            if(!messagesCache[clientKey]) messagesCache[clientKey] = [];
            const idx = messagesCache[clientKey].findIndex(m => m.id === res.message.id);
            if(idx === -1) messagesCache[clientKey].push(res.message);
            else messagesCache[clientKey][idx] = res.message;
            if(activeChatKey === clientKey) renderMessages(clientKey);
          }
          await loadConversations();
          renderTrashList();
        }catch(err){ showToast(err.message); }
      };

      el.querySelector('[data-action="purge"]').onclick = async e => {
        e.stopPropagation();
        if(!confirm("Удалить это сообщение из корзины навсегда?")) return;
        try{
          await apiFetch(`/api/trash/${item.id}`, { method: "DELETE" });
          renderTrashList();
        }catch(err){ showToast(err.message); }
      };

      chatListEl.appendChild(el);
    });
  }catch(err){
    chatListEl.innerHTML = `<div class="chat-list-empty">${escapeHtml(err.message)}</div>`;
  }
}

let searchDebounce;
searchInput.addEventListener("input", e=>{
  clearTimeout(searchDebounce);
  const q = e.target.value.trim();
  if(!q){
    if(chatListTab === "trash") renderTrashList();
    else renderChatList();
    return;
  }
  searchDebounce = setTimeout(()=> doSearch(q), 300);
});

async function doSearch(q){
  try{
    const results = await apiFetch("/api/users?q="+encodeURIComponent(q));
    searchMode = true;
    chatListEl.innerHTML = `<div class="search-result-hint">Результаты поиска</div>`;
    if(results.length===0){
      chatListEl.innerHTML += `<div class="search-result-hint">Никого не найдено</div>`;
      return;
    }
    results.forEach(u=>{
      const item = document.createElement("div");
      item.className = "chat-item";
      const conv = Object.assign({}, u, { type: "user", key: chatKey("user", u.id) });
      item.onclick = () => openChat(conv);

      const avatarDiv = document.createElement("div");
      avatarDiv.className = "avatar";
      setAvatarBg(avatarDiv, u);

      const infoDiv = document.createElement("div");
      infoDiv.className = "chat-info";
      infoDiv.innerHTML = `
        <div class="row1"><span class="name">${escapeHtml(u.displayName)}</span></div>
        <div class="row2"><span class="last-msg">@${escapeHtml(u.username)}</span></div>
      `;

      item.appendChild(avatarDiv);
      item.appendChild(infoDiv);
      chatListEl.appendChild(item);
    });
  }catch(e){ console.error(e); }
}

/* ===================== CHAT WINDOW ===================== */
const chatWindowEl = document.getElementById("chatWindow");

async function openChat(conv){
  if(activeChatKey){
    const oldInput = document.getElementById("msgInput");
    if(oldInput) setDraft(activeChatKey, oldInput.value);
  }
  const type = conv.type || "user";
  activeChatKey = chatKey(type, conv.id);
  activeChat = Object.assign({}, conv, { type, key: activeChatKey });
  searchInput.value = "";
  pendingAttachment = null;
  replyingTo = null;

  const isGroup = type === "group";
  const isBot = !isGroup && !!conv.isBot;

  chatWindowEl.innerHTML = `
    <div class="chat-header">
      <button class="back-btn" id="backBtn" aria-label="Назад">${icon("arrowLeft")}</button>
      <div class="avatar" style="width:40px;height:40px;font-size:15px;" id="headerAvatar"></div>
      <div class="header-info">
        <div class="name">${escapeHtml(conv.displayName || "")}</div>
        <div class="status${isBot ? " bot" : ""}" id="headerStatus">${isGroup ? "Группа" : isBot ? "Бот" : "..."}</div>
      </div>
      <div class="header-actions">
        <button class="icon-btn" id="chatSearchBtn" title="Поиск в чате" aria-label="Поиск в чате">${icon("search")}</button>
        ${isGroup
          ? `<button class="icon-btn" id="groupInfoBtn" title="Информация о группе" aria-label="Информация о группе">${icon("info")}</button>`
          : isBot
            ? `<button class="icon-btn" id="botEditBtn" title="Настроить бота" aria-label="Настроить бота">${icon("terminal")}</button>`
            : `<button class="icon-btn" id="audioCallBtn" title="Аудиозвонок" aria-label="Аудиозвонок">${icon("phone")}</button>
               <button class="icon-btn" id="videoCallBtn" title="Видеозвонок" aria-label="Видеозвонок">${icon("video")}</button>`}
        <button class="icon-btn" id="chatMoreBtn" title="Настройки чата" aria-label="Настройки чата">${icon("more")}</button>
      </div>
    </div>
    <div class="pin-bar hidden" id="pinBar">
      <span class="pin-bar-icon">${icon("pin")}</span>
      <button class="pin-bar-body" id="pinBarOpen" title="Перейти к сообщению">
        <span class="pin-bar-title" id="pinBarTitle">Закреплённое сообщение</span>
        <span class="pin-bar-text" id="pinBarText"></span>
      </button>
      <button class="pin-bar-close" id="unpinBtn" title="Открепить" aria-label="Открепить">${icon("x")}</button>
    </div>
    <div class="messages" id="messages"></div>
    <div class="typing-indicator" id="typingIndicator" style="opacity:0;"></div>
    <div class="attach-preview hidden" id="attachPreview"></div>
    <div class="reply-bar hidden" id="replyBar">
      <div class="reply-bar-accent"></div>
      <div class="reply-bar-info">
        <span class="reply-bar-name" id="replyBarName"></span>
        <span class="reply-bar-text" id="replyBarText"></span>
      </div>
      <button class="cancel-reply" id="cancelReplyBtn" title="Отменить ответ" aria-label="Отменить ответ">${icon("x")}</button>
    </div>
    <div class="recording-bar hidden" id="recordingBar">
      <span class="recording-dot"></span>
      <span class="recording-label">Запись голосового</span>
      <span class="recording-time" id="recordingTime">0:00</span>
      <button type="button" class="recording-stop" id="recordingStopBtn">Отправить</button>
    </div>
    <div class="input-area">
      ${isBot ? "" : `<label class="attach-btn" title="Прикрепить файл (любой формат)">
        ${icon("paperclip")}
        <input type="file" id="attachFileInput" hidden>
      </label>
      <button type="button" class="tool-btn" id="pollBtn" title="Создать опрос" aria-label="Создать опрос">${icon("poll")}</button>`}
      <textarea id="msgInput" rows="1" placeholder="${isBot ? "Введите строку в stdin бота..." : "Написать сообщение..."}"></textarea>
      ${isBot ? "" : `<button type="button" class="tool-btn mic-btn" id="micBtn" title="Голосовое сообщение" aria-label="Голосовое сообщение">${icon("mic")}</button>
      <button type="button" class="tool-btn" id="scheduleBtn" title="Отправить позже" aria-label="Отправить позже">${icon("clock")}</button>`}
      <button class="send-btn" id="sendBtn" title="Отправить" aria-label="Отправить">${icon("send")}</button>
    </div>
  `;

  setAvatarBg(document.getElementById("headerAvatar"), conv);
  if(isBot) updateBotHeader();
  pinnedMessage = null;
  loadChatBackground(activeChatKey);

  const input = document.getElementById("msgInput");
  input.value = drafts[activeChatKey] || "";
  autoGrowInput(input);
  document.getElementById("sendBtn").onclick = sendMessage;
  input.addEventListener("keydown", e=>{
    if(e.key === "Enter" && !e.shiftKey){
      e.preventDefault();
      sendMessage();
    }
  });
  input.addEventListener("input", ()=>{
    setDraft(activeChatKey, input.value);
    autoGrowInput(input);
    if(!socket || isBot) return;
    if(isGroupChat()) socket.emit("typing", { groupId: activeChat.id });
    else socket.emit("typing", { to: activeChat.id });
  });
  input.focus();

    if(!isBot){
      const attachFile=document.getElementById("attachFileInput");
      attachFile.addEventListener("change", handleAttachFile);
      const attachBtn=document.querySelector(".attach-btn");
      if(attachBtn){
        attachBtn.onclick=e=>{
          // Клик по самому input (в том числе программный из меню) не перехватываем,
          // иначе preventDefault отменяет открытие системного выбора файла.
          if(e.target===attachFile) return;
          e.preventDefault();
          toggleAttachmentMenu();
        };
        attachBtn.style.cursor="pointer";
      }
      const menu=ensureAttachmentMenu();
      const folderBtn=menu.querySelector('[data-menu="folder"]');
      if(folderBtn) folderBtn.onclick=openFolderPicker;
      document.getElementById("pollBtn").onclick=openPollModal;
      document.getElementById("micBtn").onclick=toggleVoiceRecording;
      const scheduleBtn=document.getElementById("scheduleBtn");
      if(scheduleBtn) scheduleBtn.onclick=openScheduleModal;
    const stopRecBtn = document.getElementById("recordingStopBtn");
    if(stopRecBtn) stopRecBtn.onclick = stopVoiceRecording;
  }
  document.getElementById("cancelReplyBtn").onclick = cancelReply;
  document.getElementById("chatSearchBtn").onclick = openChatSearch;
  document.getElementById("chatMoreBtn").onclick = openChatOptions;
  document.getElementById("unpinBtn").onclick = unpinCurrent;

  if(isGroup){
    document.getElementById("groupInfoBtn").onclick = openGroupInfo;
  } else if(isBot){
    document.getElementById("botEditBtn").onclick = () => openBotsModal(activeChat.id);
  } else {
    document.getElementById("audioCallBtn").onclick = () => startCall("audio");
    document.getElementById("videoCallBtn").onclick = () => startCall("video");
  }

  const backBtn = document.getElementById("backBtn");
  if(backBtn) backBtn.onclick = ()=> document.getElementById("sidebar").classList.remove("hidden-mobile");
  document.getElementById("sidebar").classList.add("hidden-mobile");

  if(isGroup){
    try{
      const info = await apiFetch("/api/groups/"+conv.id);
      if(activeChatKey !== chatKey("group", conv.id)) return;
      activeChat = Object.assign({}, activeChat, info, { type: "group", key: activeChatKey });
      setAvatarBg(document.getElementById("headerAvatar"), activeChat);
      updateGroupHeader();
    }catch(e){ console.error(e); }

    try{
      const msgs = await apiFetch(`/api/groups/${conv.id}/messages`);
      if(activeChatKey !== chatKey("group", conv.id)) return;
      messagesCache[activeChatKey] = msgs;
      renderMessages(activeChatKey);
    }catch(e){ console.error(e); }
  } else {
    if(isBot){
      updateBotHeader();
    } else {
      try{
        const st = await apiFetch("/api/online/"+conv.id);
        if(activeChatKey !== chatKey("user", conv.id)) return;
        updateHeaderStatus(st.online);
      }catch(e){}
    }

    try{
      const msgs = await apiFetch("/api/messages/"+conv.id);
      if(activeChatKey !== chatKey("user", conv.id)) return;
      messagesCache[activeChatKey] = msgs;
      renderMessages(activeChatKey);
      const messagesEl = document.getElementById("messages");
      if(messagesEl && isBot) messagesEl.classList.add("bot-chat");
    }catch(e){ console.error(e); }
  }

  renderChatList();
  loadConversations();
  loadPinnedMessage();

  // Открытый чат считается прочитанным, даже если новых событий не было
  if(socket){
    if(isGroup) socket.emit("mark_group_read", { groupId: activeChat.id });
    else socket.emit("mark_read", { from: activeChat.id });
  }
}

function updateHeaderStatus(online){
  const el = document.getElementById("headerStatus");
  if(!el) return;
  el.textContent = online ? "в сети" : "не в сети";
  el.classList.toggle("online", !!online);
}

function updateGroupHeader(){
  if(!isGroupChat()) return;
  const nameEl = document.querySelector(".chat-header .name");
  if(nameEl) nameEl.textContent = activeChat.displayName || "";
  const el = document.getElementById("headerStatus");
  if(el){
    el.classList.remove("online");
    const n = activeChat.members ? activeChat.members.length : (activeChat.membersCount || 0);
    el.textContent = n ? `Участников: ${n}` : "Группа";
  }
}

function parseMediaMeta(meta){
  if(!meta) return null;
  if(typeof meta==="object") return meta;
  try{return JSON.parse(meta);}catch(e){return null;}
}

function formatFileSize(size){
  const n=Number(size)||0;
  if(n<1024)return n+" Б";
  if(n<1024*1024)return Math.round(n/1024)+" КБ";
  return (n/(1024*1024)).toFixed(n<10*1024*1024?1:0)+" МБ";
}

function renderVoiceMessage(m){
  const meta=parseMediaMeta(m.mediaMeta)||{};
  const peaks=Array.isArray(meta.peaks)&&meta.peaks.length?meta.peaks:Array.from({length:56},(_,i)=>.12+Math.abs(Math.sin(i*1.7))*(.22+((i*13)%17)/100));
  const id="voice-"+m.id;
  const duration=Number(meta.duration)||0;
  setTimeout(()=>setupVoiceCanvas(id,m.mediaUrl,peaks,duration),0);
  return `<div class="audio-wave-message" id="${id}"><button type="button" class="wave-play" title="Слушать">▶</button><canvas class="wave-canvas voice-spark"></canvas><span class="wave-time">${duration?fmtDuration(duration):"0:00"}</span></div>`;
}

const voicePlayers=new Map();
function setupVoiceCanvas(id,url,peaks,duration){
  const wrap=document.getElementById(id);
  if(!wrap)return;
  const canvas=wrap.querySelector("canvas");
  const play=wrap.querySelector(".wave-play");
  const time=wrap.querySelector(".wave-time");
  const ctx=canvas.getContext("2d");
  const draw=(progress=0,playing=false)=>{
    const dpr=devicePixelRatio||1,w=canvas.clientWidth||230,h=canvas.clientHeight||42;
    canvas.width=w*dpr;canvas.height=h*dpr;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
    const grad=ctx.createLinearGradient(0,0,w,0);grad.addColorStop(0,"var(--accent)");grad.addColorStop(.5,"var(--accent-2)");grad.addColorStop(1,"var(--accent-light)");
    ctx.strokeStyle=grad;ctx.lineWidth=2;ctx.lineCap="round";ctx.shadowColor="var(--accent-light)";ctx.shadowBlur=playing?9:3;
    const gap=w/peaks.length;
    peaks.forEach((p,i)=>{
      const passed=i/peaks.length<=progress;
      ctx.globalAlpha=passed?1:.48;
      const hbar=4+p*(h-10)*(playing&&passed?(1+(.18*Math.sin(performance.now()/70+i))):1);
      ctx.beginPath();ctx.moveTo(i*gap+gap/2,h/2-hbar/2);ctx.lineTo(i*gap+gap/2,h/2+hbar/2);ctx.stroke();
    });
    ctx.globalAlpha=1;
  };
  draw();

  play.onclick=async()=>{
    let player=voicePlayers.get(id);
    if(player&&player.player&&!player.player.paused){player.player.pause();play.textContent="▶";return;}
    const audio=player?player.player:new Audio(url);
    voicePlayers.set(id,{player:audio});
    play.textContent="Ⅱ";
    audio.onended=()=>{play.textContent="▶";time.textContent=fmtDuration(duration||audio.duration||0);draw(1,false);};
    audio.ontimeupdate=()=>{
      const total=duration||audio.duration||1;
      const progress=Math.min(1,audio.currentTime/total);
      time.textContent=fmtDuration(Math.max(0,total-audio.currentTime));
      draw(progress,true);
      requestAnimationFrame(()=>{if(!audio.paused){} });
    };
    try{await audio.play();}catch(e){showToast("Не удалось воспроизвести голосовое");}
  };

  canvas.onclick=()=>play.click();
  const speedWrap=document.createElement("button");
  speedWrap.type="button";speedWrap.className="wave-speed";speedWrap.title="Скорость";speedWrap.text="1×";
  const speeds=[1,1.25,1.5,2,0.75];let si=0;
  speedWrap.onclick=e=>{e.stopPropagation();si=(si+1)%speeds.length;speedWrap.textContent=speeds[si]+"×";const p=voicePlayers.get(id);if(p)p.player.playbackRate=speeds[si];};
  wrap.appendChild(speedWrap);
}
function renderMediaContent(m){
  if(!m.mediaUrl && m.type !== "folder") return "";
  if(m.type === "image"){
    return `<img class="msg-image" src="${m.mediaUrl}" onclick="window.open('${m.mediaUrl}','_blank')">`;
  }
  if(m.type === "video"){
    return `<video class="msg-video" src="${m.mediaUrl}" controls></video>`;
  }
  if(m.type === "folder"){
    const meta=parseMediaMeta(m.mediaMeta);
    const files=meta&&Array.isArray(meta.files)?meta.files:[];
    return `<div class="folder-card"><div class="folder-icon">${icon("file")}</div><div class="folder-meta"><span class="folder-meta-name">${escapeHtml(m.mediaName||"Папка")}</span><span class="folder-meta-count">${files.length} ${files.length===1?"файл":"файлов"}</span></div></div>${files.length?`<div class="folder-files">${files.map(f=>`<a class="folder-file" href="${escapeHtml(f.url)}" target="_blank" rel="noopener"><span>${escapeHtml(f.name)}</span><span>${formatFileSize(f.size)}</span></a>`).join("")}</div>`:""}`;
  }
  if(m.type === "audio"){
    return renderVoiceMessage(m);
  }
  return `<a class="msg-file" href="${m.mediaUrl}" target="_blank">${icon("file")}<span>${escapeHtml(m.mediaName || "Файл")}</span></a>`;
}

function findMessageById(id){
  for(const uid in messagesCache){
    const m = messagesCache[uid].find(m => m.id === id);
    if(m) return m;
  }
  return null;
}

function replyAuthorName(replyTo){
  if(!replyTo) return "";
  if(replyTo.from === currentUser.id) return "Вы";
  if(replyTo.fromName) return replyTo.fromName;
  const conv = conversations.find(c => c.type === "user" && c.id === replyTo.from);
  if(conv) return conv.displayName;
  if(activeChat && activeChat.members){
    const member = activeChat.members.find(x => x.id === replyTo.from);
    if(member) return member.displayName;
  }
  return "Собеседник";
}

function replyPreviewText(m){
  if(m.deleted) return "Сообщение удалено";
  if(m.type && m.type !== "text"){
    const labels = { image: "Фото", video: "Видео", audio: "Аудио" };
    const label = labels[m.type] || "Файл";
    return m.text ? label + " " + m.text : label;
  }
  return m.text || "";
}

function renderReplyQuote(replyTo){
  if(!replyTo) return "";
  return `
    <div class="reply-quote" onclick="scrollToMessage(${replyTo.id})" title="Перейти к сообщению">
      <span class="reply-quote-name">${escapeHtml(replyAuthorName(replyTo))}</span>
      <span class="reply-quote-text">${escapeHtml(replyTo.deleted ? "Сообщение удалено" : (replyTo.text || ""))}</span>
    </div>`;
}

function renderMessages(key){
  const container = document.getElementById("messages");
  if(!container) return;
  const isGroup = key.indexOf("g:") === 0;
  const msgs = messagesCache[key] || [];
  let lastDay = "";

  container.innerHTML = msgs.map((m, i) => {
    const isOut = m.from===currentUser.id;
    const bubbleClasses = ["bubble", isOut?"out":"in"];
    if(m.deleted) bubbleClasses.push("deleted");
    if(m.botError) bubbleClasses.push("bot-error");
    if(pinnedMessage && pinnedMessage.id === m.id) bubbleClasses.push("pinned-msg");

    const day = fmtDay(m.createdAt);
    let separator = "";
    if(day !== lastDay){
      separator = `<div class="day-separator"><span>${escapeHtml(day)}</span></div>`;
      lastDay = day;
    }

    let inner = "";
    if(m.deleted){
      inner = `<span class="deleted-note">${icon("ban")}<span>Сообщение удалено</span></span>`;
    } else {
      if(isGroup && !isOut){
        const prev = msgs[i-1];
        if(!prev || prev.from !== m.from){
          inner += `<span class="sender-name">${escapeHtml(m.fromName || "Участник")}</span>`;
        }
      }
      if(m.forwardedName){
        inner += `<span class="forwarded-label">${icon("forward")}<span>Переслано от ${escapeHtml(m.forwardedName)}</span></span>`;
      }
      inner += renderReplyQuote(m.replyTo);
      inner += renderMediaContent(m);
      if(m.text && !m.poll) inner += `<span class="msg-text">${formatMessageText(m.text)}</span>`;
      if(m.poll) inner += renderPoll(m);
      if(m.markup) inner += renderInlineKeyboard(m);
      if(m.reactions) inner += renderReactionChips(m);
    }

    const actions = (!m.deleted) ? `
      <div class="msg-actions">
        <button class="msg-action-btn" onclick="toggleReactionPicker(event, ${m.id})" title="Реакция" aria-label="Реакция">${icon("heart")}</button>
        <button class="msg-action-btn" onclick="startReply(${m.id})" title="Ответить" aria-label="Ответить">${icon("reply")}</button>
        <button class="msg-action-btn" onclick="forwardMessage(${m.id})" title="Переслать" aria-label="Переслать">${icon("forward")}</button>
        <button class="msg-action-btn" onclick="pinMessage(${m.id})" title="Закрепить" aria-label="Закрепить">${icon("pin")}</button>
        ${isOut && m.type === "text" ? `<button class="msg-action-btn" onclick="editMessage(${m.id})" title="Редактировать" aria-label="Редактировать">${icon("edit")}</button>` : ""}
        <button class="msg-action-btn" onclick="deleteMessage(${m.id}, false)" title="Удалить у себя" aria-label="Удалить у себя">${icon("trash")}</button>
        ${isOut ? `<button class="msg-action-btn danger" onclick="deleteMessage(${m.id}, true)" title="Удалить у всех" aria-label="Удалить у всех">${icon("trash")}</button>` : ""}
      </div>
    ` : "";

    let ticks = "";
    if(isOut && !isGroup && !m.deleted){
      ticks = `<span class="msg-ticks${m.read ? " read" : ""}" title="${m.read ? "Прочитано" : "Отправлено"}">${icon(m.read ? "checkDouble" : "check")}</span>`;
    }

    return `
      ${separator}
      <div class="msg-row ${isOut?'out':'in'}" data-id="${m.id}" ondblclick="startReply(${m.id})">
        ${actions}
        <div class="${bubbleClasses.join(' ')}">
          ${inner}
          <span class="meta">${m.edited ? '<span class="edited-tag">изменено</span>' : ''} ${fmtTime(m.createdAt)}${ticks}</span>
        </div>
      </div>
    `;
  }).join("");

  container.querySelectorAll(".bot-btn[data-cb]").forEach(btn => {
    btn.addEventListener("click", () => pressBotButton(btn.getAttribute("data-msg-id"), btn.getAttribute("data-cb")));
  });

  container.scrollTop = container.scrollHeight;
}

function renderReactionChips(m){
  const reactions = m.reactions || {};
  const chips = REACTIONS.map(r => {
    const users = Array.isArray(reactions[r.key]) ? reactions[r.key] : [];
    if(!users.length) return "";
    const active = users.includes(currentUser.id);
    return `<button class="reaction-chip${active ? " active" : ""}" onclick="reactToMessage(${m.id}, '${r.key}')" title="${escapeHtml(r.label)}">
      ${reactionIcon(r.key)}<span>${users.length}</span>
    </button>`;
  }).join("");
  return chips ? `<div class="msg-reactions">${chips}</div>` : "";
}

function renderPoll(m){
  const poll = m.poll;
  const options = Array.isArray(poll.options) ? poll.options : [];
  const total = options.reduce((sum, o) => sum + (Array.isArray(o.voters) ? o.voters.length : 0), 0);
  const myVotes = options.map((o, idx) => (Array.isArray(o.voters) && o.voters.includes(currentUser.id) ? idx : -1)).filter(i => i >= 0);
  const rows = options.map((o, idx) => {
    const count = Array.isArray(o.voters) ? o.voters.length : 0;
    const percent = total ? Math.round((count / total) * 100) : 0;
    const voted = myVotes.includes(idx);
    return `<button type="button" class="poll-option${voted ? " voted" : ""}" onclick="votePoll(${m.id}, ${idx})">
      <span class="poll-fill" style="width:${percent}%"></span>
      <span class="poll-option-text">${escapeHtml(o.text)}${voted ? ` ${icon("check")}` : ""}</span>
      <span class="poll-option-count">${count}</span>
    </button>`;
  }).join("");
  return `<div class="poll">
    <div class="poll-question">${escapeHtml(poll.question)}</div>
    <div class="poll-options-list">${rows}</div>
    <div class="poll-foot">${poll.multi ? "Несколько ответов · " : ""}Голосов: ${total}</div>
  </div>`;
}

function renderInlineKeyboard(m){
  const rows = (m.markup && Array.isArray(m.markup.inline_keyboard)) ? m.markup.inline_keyboard : [];
  if(!rows.length) return "";
  const html = rows.map(row =>
    `<div class="bot-kb-row">${row.map(btn => {
      if(btn.url){
        return `<a class="bot-btn" href="${escapeHtml(btn.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(btn.text)}</a>`;
      }
      return `<button type="button" class="bot-btn" data-msg-id="${m.id}" data-cb="${escapeHtml(btn.callback_data || "")}">${escapeHtml(btn.text)}</button>`;
    }).join("")}</div>`
  ).join("");
  return `<div class="bot-keyboard">${html}</div>`;
}

/* ===================== REPLY ===================== */
function startReply(id){
  const msg = findMessageById(id);
  if(!msg || msg.deleted) return;
  replyingTo = msg;

  const bar = document.getElementById("replyBar");
  if(!bar) return;
  document.getElementById("replyBarName").textContent = replyAuthorName(msg);
  document.getElementById("replyBarText").textContent = replyPreviewText(msg);
  bar.classList.remove("hidden");

  const input = document.getElementById("msgInput");
  if(input) input.focus();
}

function cancelReply(){
  replyingTo = null;
  const bar = document.getElementById("replyBar");
  if(bar) bar.classList.add("hidden");
}

function scrollToMessage(id){
  const container = document.getElementById("messages");
  if(!container) return;
  const row = container.querySelector(`.msg-row[data-id="${id}"]`);
  if(!row) return;
  row.scrollIntoView({ behavior: "smooth", block: "center" });
  row.classList.remove("highlight");
  // перезапуск анимации
  void row.offsetWidth;
  row.classList.add("highlight");
  setTimeout(()=> row.classList.remove("highlight"), 1500);
}

/* ===================== ATTACHMENT MENU ===================== */
let attachmentMenu = null;

function ensureAttachmentMenu(){
  if(attachmentMenu){
    // После перерисовки окна чата меню остаётся в памяти, но выпадает из DOM.
    if(!attachmentMenu.isConnected){
      const cw=document.getElementById("chatWindow");
      (cw||document.body).appendChild(attachmentMenu);
    }
    return attachmentMenu;
  }
  const menu=document.createElement("div");
  menu.className="attach-menu hidden";
  menu.id="attachMenu";
  menu.innerHTML=`
    <div class="attach-menu-grid">
      <button type="button" data-menu="image">${icon("file")}<span>Фото</span></button>
      <button type="button" data-menu="video">${icon("video")}<span>Видео</span></button>
      <button type="button" data-menu="archive">${icon("file")}<span>Архив ZIP</span></button>
      <button type="button" data-menu="text">${icon("file")}<span>Текстовый файл</span></button>
      <button type="button" data-menu="presentation">${icon("copy")}<span>Презентация</span></button>
      <button type="button" data-menu="exe">${icon("terminal")}<span>EXE-файл</span></button>
      <button type="button" data-menu="folder" style="grid-column:1/-1">${icon("users")}<span>Целая папка</span></button>
    </div>`;
  const chatWindow=document.getElementById("chatWindow");
  (chatWindow||document.body).appendChild(menu);
  attachmentMenu=menu;

  menu.queryListenerAdded=true;
  menu.querySelectorAll("[data-menu]").forEach(b=>b.onclick=()=>openAttachmentPicker(b.dataset.menu));
  document.addEventListener("pointerdown",e=>{
    if(!e.target.closest("#attachMenu") && !e.target.closest(".attach-btn")) menu.classList.add("hidden");
  });
  return menu;
}

function openAttachmentPicker(kind){
  const input=document.getElementById("attachFileInput");
  if(!input) return;
  const accepts={
    image:"image/*",
    video:"video/*",
    archive:".zip,.rar,.7z,.tar,.gz",
    text:".txt,.md,.csv,.log,.json,.xml,.html,.css,.js,.ts",
    presentation:".ppt,.pptx,.odp,.key",
    exe:".exe,.msi,.bat,.com",
  };
  input.accept=accepts[kind]||"*/*";
  input.multiple=false;
  input.dataset.folder="0";
  if(kind===kind && attachmentMenu) attachmentMenu.classList.add("hidden");
  input.click();
}

function openFolderPicker(){
  const input=document.createElement("input");
  input.type="file";
  input.hidden=true;
  input.multiple=true;
  input.setAttribute("webkitdirectory","");
  input.setAttribute("directory","");
  input.onchange=e=>handleFolderFiles(e.target.files);
  document.body.appendChild(input);
  input.click();
  setTimeout(()=>input.remove(),1000);
}

function toggleAttachmentMenu(){
  const menu=ensureAttachmentMenu();
  menu.classList.toggle("hidden");
  if(!menu.classList.contains("hidden")){
    menu.animate([
      {transform:"translateY(22px) rotate(-5deg) scale(.72)",opacity:0},
      {transform:"translateY(0) rotate(0) scale(1)",opacity:1}
    ],{duration:260,easing:"cubic-bezier(.2,.8,.2,1)"});
  }
}
async function handleAttachFile(e){
  const file = e.target.files[0];
  if(!file) return;

  let type = "file";
  if(file.type.startsWith("image/")) type = "image";
  else if(file.type.startsWith("video/")) type = "video";
  else if(file.type.startsWith("audio/")) type = "audio";

  pendingAttachment = { file, type, previewUrl: URL.createObjectURL(file) };
  pendingFolder = null;
  const previewEl = document.getElementById("attachPreview");
  if(!previewEl) return;
  previewEl.classList.remove("hidden");

  if(type === "image"){
    previewEl.innerHTML = `
      <div class="media-editor">
        <div class="media-editor-stage"><img id="imageEditPreview" src="${pendingAttachment.previewUrl}" alt=""></div>
        <div class="media-editor-tools">
          <button type="button" data-photo-action="rotate-left">↶ Повернуть</button>
          <button type="button" data-photo-action="rotate-right">↷ Повернуть</button>
          <button type="button" data-photo-action="flip">⇄ Отразить</button>
          <button type="button" data-photo-ratio="1:1">1:1</button>
          <button type="button" data-photo-ratio="4:5">4:5</button>
          <button type="button" data-photo-ratio="16:9">16:9</button>
          <button type="button" data-photo-ratio="9:16">9:16</button>
          <button type="button" data-photo-action="reset">Сброс</button>
          <button type="button" class="cancel-attach" onclick="cancelAttachment()" aria-label="Убрать">${icon("x")}</button>
        </div>
      </div>`;
    setupImageEditor();
  }else if(type === "video"){
    previewEl.innerHTML = `<div class="media-editor"><div class="media-editor-stage"><video id="videoEditPreview" src="${pendingAttachment.previewUrl}" controls></video></div><div class="media-editor-tools"><button type="button" onclick="cancelAttachment()">Отменить</button><button type="button" onclick="sendMessage()">Отправить видео</button></div></div>`;
  }else{
    previewEl.innerHTML = `<span class="attach-name">${icon("file")} ${escapeHtml(file.name)}</span> <button class="cancel-attach" onclick="cancelAttachment()" aria-label="Убрать вложение">${icon("x")}</button>`;
  }
}

let photoEditorState={rotation:0,flip:-1,ratio:null};
function setupImageEditor(){
  photoEditorState={rotation:0,flip:-1,ratio:null};
  const img=document.getElementById("imageEditPreview");
  if(!img) return;
  const apply=()=>{
    img.style.transform=`rotate(${photoEditorState.rotation}deg) scaleX(${photoEditorState.flip})`;
    const stage=img.parentElement;
    if(stage){
      stage.style.aspectRatio=photoEditorState.ratio||"auto";
      stage.style.height=photoEditorState.ratio?"280px":"auto";
    }
  };
  document.querySelectorAll("[data-photo-action],[data-photo-ratio]").forEach(b=>{
    b.onclick=()=>{
      const action=b.dataset.photoAction;
      const ratio=b.dataset.photoRatio;
      if(action==="rotate-left") photoEditorState.rotation-=90;
      if(action==="rotate-right") photoEditorState.rotation+=90;
      if(action==="flip") photoEditorState.flip*=-1;
      if(action==="reset") photoEditorState={rotation:0,flip:-1,ratio:null};
      if(ratio) photoEditorState.ratio=ratio.replace(":","/");
      apply();
    };
  });
  apply();
}

async function handleFolderFiles(fileList){
  if(!fileList || !fileList.length) return;
  const files=[...fileList].slice(0,100);
  const first=files[0];
  const pathName=first.webkitRelativePath||"";
  const folderName=pathName.includes("/")?pathName.split("/")[0]:"Папка";
  pendingFolder={folder:folderName,files};
  pendingAttachment=null;
  const preview=document.getElementById("attachPreview");
  if(preview){
    preview.classList.remove("hidden");
    preview.innerHTML=`<div class="folder-card"><div class="folder-icon">${icon("file")}</div><div class="folder-meta"><span class="folder-meta-name">${escapeHtml(folderName)}</span><span class="folder-meta-count">${files.length} ${files.length===1?"файл":"файлов"}</span></div><button class="cancel-attach" onclick="cancelAttachment()" aria-label="Убрать папку">${icon("x")}</button></div>`;
  }
}

function cancelAttachment(){
  pendingAttachment = null;
  pendingFolder = null;
  const previewEl = document.getElementById("attachPreview");
  if(previewEl){ previewEl.classList.add("hidden"); previewEl.innerHTML=""; }
  const fileInput = document.getElementById("attachFileInput");
  if(fileInput) fileInput.value="";
  if(voiceDraft){
    voiceDraft=null;
    const bar=document.getElementById("voiceDraftBar");
    if(bar) bar.remove();
  }
}

/* ===================== SEND MESSAGE ===================== */
function getSelectedFile(){
  // Запасной путь: если обработчик change почему-то не сработал,
  // берём файл прямо из input в момент отправки.
  const fileInput = document.getElementById("attachFileInput");
  const file = fileInput && fileInput.files && fileInput.files[0];
  if(!file) return null;
  let type = "file";
  if(file.type.startsWith("image/")) type = "image";
  else if(file.type.startsWith("video/")) type = "video";
  else if(file.type.startsWith("audio/")) type = "audio";
  return { file, type };
}

async function sendFolder(){
  if(!pendingFolder || !activeChat) return;
  const sendBtn=document.getElementById("sendBtn");
  if(sendBtn) sendBtn.disabled=true;
  try{
    const form=new FormData();
    form.append("folder",pendingFolder.folder);
    pendingFolder.files.forEach(f=>form.append("files",f,f.webkitRelativePath||f.name));
    const uploaded=await apiUpload("/api/upload/folder",form);
    const meta={voice:false,files:uploaded.files};
    socket.emit("send_message",Object.assign({
      type:"folder",
      mediaUrl:null,
      mediaName:uploaded.folder,
      mediaMeta:meta,
      text:"",
      replyTo:replyingTo?replyingTo.id:null,
    },isGroupChat()?{groupId:activeChat.id}:{to:activeChat.id}));
    playMessageSentSound();
    cancelAttachment();
  }catch(err){ showToast("Не удалось отправить папку: "+err.message); }
  finally{ if(sendBtn){sendBtn.disabled=false;sendBtn.innerHTML=icon("send");} }
}

async function sendMessage(){
  const input = document.getElementById("msgInput");
  if(!input || !activeChat) return;
  const text = input.value.trim();

  if(pendingFolder){ await sendFolder(); return; }

  // Файл можно отправить без текста: проверяем вложение раньше текста
  const attachment = pendingAttachment || getSelectedFile();

  if(attachment){
    pendingAttachment = attachment;
    const sendBtn = document.getElementById("sendBtn");
    sendBtn.disabled = true;
    sendBtn.textContent = "...";
    try{
      const formData = new FormData();
      formData.append("file", pendingAttachment.file);
      const uploaded = await apiUpload("/api/upload/media", formData);
      socket.emit("send_message", Object.assign({
        type: uploaded.type,
        mediaUrl: uploaded.url,
        mediaName: uploaded.name,
        text: text || "",
        replyTo: replyingTo ? replyingTo.id : null,
      }, isGroupChat() ? { groupId: activeChat.id } : { to: activeChat.id }));
      playMessageSentSound();
      cancelAttachment();
      cancelReply();
      input.value = "";
      setDraft(activeChatKey, "");
      autoGrowInput(input);
    }catch(err){
      alert("Ошибка загрузки файла: " + err.message);
    }finally{
      sendBtn.disabled = false;
      sendBtn.innerHTML = icon("send");
    }
    return;
  }

  if(!text || !activeChat) return;
  socket.emit("send_message", Object.assign({
    text,
    type: "text",
    replyTo: replyingTo ? replyingTo.id : null,
  }, isGroupChat() ? { groupId: activeChat.id } : { to: activeChat.id }));
  playMessageSentSound();
  input.value = "";
  setDraft(activeChatKey, "");
  autoGrowInput(input);
  cancelReply();
}

/* ===================== EDIT / DELETE MESSAGES ===================== */
async function editMessage(id){
  let msg = null;
  for(const uid in messagesCache){
    msg = messagesCache[uid].find(m => m.id === id);
    if(msg) break;
  }
  if(!msg) return;

  const newText = prompt("Редактировать сообщение:", msg.text);
  if(newText === null || !newText.trim() || newText === msg.text) return;

  try{
    await apiFetch(`/api/messages/${id}`, { method: "PUT", body: JSON.stringify({ text: newText.trim() }) });
  }catch(err){
    alert("Не удалось отредактировать: " + err.message);
  }
}

async function deleteMessage(id, everyone){
  const confirmMsg = everyone ? "Удалить сообщение у всех участников чата?" : "Удалить сообщение только у себя?";
  if(!confirm(confirmMsg)) return;

  try{
    await apiFetch(`/api/messages/${id}?mode=${everyone ? "everyone" : "me"}`, { method: "DELETE" });
    if(!everyone){
      // локально сразу убираем из своего кэша (сервер не пришлёт событие для этого случая себе так же явно)
      for(const uid in messagesCache){
        const idx = messagesCache[uid].findIndex(m => m.id === id);
        if(idx !== -1){ messagesCache[uid].splice(idx, 1); break; }
      }
      if(activeChatKey) renderMessages(activeChatKey);
      loadConversations();
    }
  }catch(err){
    alert("Не удалось удалить: " + err.message);
  }
}

/* expose to window for inline onclick handlers */
window.editMessage = editMessage;
window.deleteMessage = deleteMessage;
window.cancelAttachment = cancelAttachment;
window.startReply = startReply;
window.cancelReply = cancelReply;
window.scrollToMessage = scrollToMessage;

/* ===================== РЕАКЦИИ ===================== */
let reactionPickerEl = null;

function closeReactionPicker(){
  if(reactionPickerEl){
    reactionPickerEl.remove();
    reactionPickerEl = null;
  }
}

function toggleReactionPicker(event, messageId){
  if(event) event.stopPropagation();
  if(reactionPickerEl && reactionPickerEl.dataset.messageId === String(messageId)){
    closeReactionPicker();
    return;
  }
  closeReactionPicker();

  const picker = document.createElement("div");
  picker.className = "reaction-picker";
  picker.dataset.messageId = String(messageId);
  picker.innerHTML = REACTIONS.map(r =>
    `<button type="button" class="reaction-pick-btn" title="${escapeHtml(r.label)}" data-key="${r.key}">${reactionIcon(r.key)}</button>`
  ).join("");
  picker.querySelectorAll("button[data-key]").forEach(btn => {
    btn.onclick = () => reactToMessage(messageId, btn.dataset.key);
  });

  const rect = event && event.currentTarget ? event.currentTarget.getBoundingClientRect() : null;
  document.body.appendChild(picker);
  if(rect){
    const left = Math.min(window.innerWidth - picker.offsetWidth - 8, Math.max(8, rect.left - 40));
    let top = rect.top - picker.offsetHeight - 8;
    if(top < 8) top = rect.bottom + 8;
    picker.style.left = left + "px";
    picker.style.top = top + "px";
  }
  reactionPickerEl = picker;
}

document.addEventListener("click", e => {
  if(reactionPickerEl && !reactionPickerEl.contains(e.target)) closeReactionPicker();
});

async function reactToMessage(messageId, reaction){
  closeReactionPicker();
  try{
    const data = await apiFetch(`/api/messages/${messageId}/react`, {
      method: "POST",
      body: JSON.stringify({ reaction }),
    });
    const msg = findMessageById(messageId);
    if(msg && data.reactions){
      msg.reactions = data.reactions;
      if(activeChatKey) renderMessages(activeChatKey);
    }
  }catch(err){
    showToast(err.message);
  }
}

/* ===================== ОПРОСЫ ===================== */
const pollModal = document.getElementById("pollModal");
const pollForm = document.getElementById("pollForm");
const pollOptionsEl = document.getElementById("pollOptions");
const pollQuestionInput = document.getElementById("pollQuestion");
const pollMultiInput = document.getElementById("pollMulti");
const pollErrorEl = document.getElementById("pollError");

function addPollOptionRow(value){
  if(!pollOptionsEl) return;
  if(pollOptionsEl.children.length >= 10) return;
  const row = document.createElement("div");
  row.className = "poll-option-row";
  row.innerHTML = `<input type="text" placeholder="Вариант ответа" maxlength="80" value="${escapeHtml(value || "")}">
    <button type="button" class="poll-remove-option" aria-label="Убрать вариант">${icon("x")}</button>`;
  row.querySelector("button").onclick = () => {
    if(pollOptionsEl.children.length <= 2){
      showToast("Нужно минимум два варианта");
      return;
    }
    row.remove();
  };
  pollOptionsEl.appendChild(row);
}

function openPollModal(){
  if(!pollModal || !activeChat) return;
  pollForm.reset();
  pollErrorEl.textContent = "";
  pollOptionsEl.innerHTML = "";
  addPollOptionRow("");
  addPollOptionRow("");
  pollModal.classList.remove("hidden");
  pollQuestionInput.focus();
}

if(document.getElementById("addPollOptionBtn")){
  document.getElementById("addPollOptionBtn").onclick = () => addPollOptionRow("");
}
if(document.getElementById("closePollBtn")){
  document.getElementById("closePollBtn").onclick = () => pollModal.classList.add("hidden");
}
if(pollModal){
  pollModal.addEventListener("click", e => { if(e.target === pollModal) pollModal.classList.add("hidden"); });
}
if(pollForm){
  pollForm.addEventListener("submit", async e => {
    e.preventDefault();
    pollErrorEl.textContent = "";
    const question = pollQuestionInput.value.trim();
    const options = [...pollOptionsEl.querySelectorAll("input")].map(i => i.value.trim()).filter(Boolean);
    if(!question){
      pollErrorEl.textContent = "Введите вопрос";
      return;
    }
    if(options.length < 2){
      pollErrorEl.textContent = "Нужно минимум два варианта";
      return;
    }
    if(!activeChat) return;

    const btn = document.getElementById("createPollBtn");
    btn.disabled = true;
    try{
      const payload = Object.assign(
        { question, options, multi: pollMultiInput.checked },
        isGroupChat() ? { groupId: activeChat.id } : { to: activeChat.id }
      );
      await apiFetch("/api/polls", { method: "POST", body: JSON.stringify(payload) });
      pollModal.classList.add("hidden");
    }catch(err){
      pollErrorEl.textContent = err.message;
    }finally{
      btn.disabled = false;
    }
  });
}

async function votePoll(messageId, optionIndex){
  try{
    const data = await apiFetch(`/api/messages/${messageId}/vote`, {
      method: "POST",
      body: JSON.stringify({ option: optionIndex }),
    });
    const msg = findMessageById(messageId);
    if(msg && data.message){
      msg.poll = data.message.poll;
      msg.reactions = data.message.reactions || msg.reactions;
      if(activeChatKey) renderMessages(activeChatKey);
    }
  }catch(err){
    showToast(err.message);
  }
}

/* ===================== ЗАКРЕПЛЁННЫЕ СООБЩЕНИЯ ===================== */
function pinQuery(){
  if(!activeChat) return "";
  return isGroupChat()
    ? "groupId=" + encodeURIComponent(activeChat.id)
    : "otherId=" + encodeURIComponent(activeChat.id);
}

function renderPinBar(){
  const bar = document.getElementById("pinBar");
  if(!bar) return;
  if(!pinnedMessage){
    bar.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");
  const title = document.getElementById("pinBarTitle");
  const text = document.getElementById("pinBarText");
  if(title) title.textContent = "Закреплённое сообщение";
  if(text) text.textContent = pinnedMessage.from === currentUser.id ? "Вы: " + replyPreviewText(pinnedMessage) : replyPreviewText(pinnedMessage);
  const openBtn = document.getElementById("pinBarOpen");
  if(openBtn) openBtn.onclick = () => scrollToMessage(pinnedMessage.id);
}

async function loadPinnedMessage(){
  if(!activeChat) return;
  try{
    const data = await apiFetch("/api/pins?" + pinQuery());
    pinnedMessage = data.message || null;
  }catch(e){
    pinnedMessage = null;
  }
  renderPinBar();
  if(activeChatKey) renderMessages(activeChatKey);
}

async function pinMessage(id){
  try{
    const data = await apiFetch("/api/pins", {
      method: "POST",
      body: JSON.stringify({ messageId: id }),
    });
    pinnedMessage = data.message || null;
    renderPinBar();
    if(activeChatKey) renderMessages(activeChatKey);
    showToast("Сообщение закреплено");
  }catch(err){
    showToast(err.message);
  }
}

async function unpinCurrent(){
  if(!activeChat) return;
  try{
    await apiFetch("/api/pins?" + pinQuery(), { method: "DELETE" });
    pinnedMessage = null;
    renderPinBar();
    if(activeChatKey) renderMessages(activeChatKey);
  }catch(err){
    showToast(err.message);
  }
}

/* ===================== НАСТРОЙКИ ЧАТА ===================== */
const chatOptionsModal = document.getElementById("chatOptionsModal");
const chatOptionsBody = document.getElementById("chatOptionsBody");

let currentAutoDeleteSeconds = 0;
let currentScheduledItems = [];

function fmtDateTime(ts){
  const d = new Date(ts);
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" }) + ", " + fmtTime(ts);
}

function scheduleRowHtml(item){
  const preview = item.text || item.mediaName || "Вложение";
  return `<div class="scheduled-row">
    <div class="scheduled-row-main">
      <span class="scheduled-time">${fmtDateTime(item.sendAt)}</span>
      <span class="scheduled-text">${escapeHtml(preview)}</span>
    </div>
    <button type="button" class="trash-action danger" data-id="${item.id}" title="Отменить" aria-label="Отменить">${icon("x")}</button>
  </div>`;
}

function renderScheduledSection(items){
  currentScheduledItems = items || [];
  const box = document.getElementById("scheduledSection");
  if(!box) return;
  if(!currentScheduledItems.length){
    box.innerHTML = `<div class="chat-option-section-title">Отложенные сообщения</div><div class="sessions-empty">Нет запланированных сообщений</div>`;
    return;
  }
  box.innerHTML = `<div class="chat-option-section-title">Отложенные сообщения</div>` + currentScheduledItems.map(scheduleRowHtml).join("");
  box.querySelectorAll("button[data-id]").forEach(btn => {
    btn.onclick = async () => {
      try{
        await apiFetch(`/api/scheduled/${btn.dataset.id}`, { method: "DELETE" });
        showToast("Отправка отменена");
        refreshChatOptionsScheduled();
      }catch(err){ showToast(err.message); }
    };
  });
}

async function refreshChatOptionsScheduled(){
  if(!chatOptionsModal || chatOptionsModal.classList.contains("hidden") || !activeChatKey) return;
  const apiKey = serverChatKey();
  try{
    const rows = await apiFetch("/api/scheduled");
    renderScheduledSection((rows || []).filter(s => s.chatKey === apiKey));
  }catch(e){}
}

async function openChatOptions(){
  if(!chatOptionsModal || !activeChat) return;
  const key = activeChatKey;
  const apiKey = serverChatKey();
  const pinned = isChatPinned(key);
  const notify = chatNotifyMode(key);
  const archived = isChatArchived(key);
  const backgroundUrl = chatBackgrounds[key] || null;
  const notifyIcon = notify === "none" ? "bellOff" : notify === "mentions" ? "at" : "bell";
  const intervals = [[0,"Выключено"],[60,"1 минута"],[3600,"1 час"],[86400,"1 день"],[604800,"7 дней"],[2592000,"30 дней"]];
  chatOptionsBody.innerHTML = `
    <button type="button" class="chat-option-row" id="optPin">
      <span>${icon("pin")}<span>Закрепить чат</span></span>
      <span class="chat-option-state">${pinned ? "Да" : "Нет"}</span>
    </button>
    <button type="button" class="chat-option-row" id="optNotify">
      <span>${icon(notifyIcon)}<span>Уведомления</span></span>
      <span class="chat-option-state">${notifyModeLabel(notify)}</span>
    </button>
    <button type="button" class="chat-option-row" id="optArchive">
      <span>${icon("archive")}<span>${archived ? "Вернуть из архива" : "В архив"}</span></span>
    </button>
    <label class="chat-option-row chat-option-select">
      <span>${icon("clock")}<span>Автоудаление</span></span>
      <select id="optAutoDelete">${intervals.map(([v,l]) => `<option value="${v}">${l}</option>`).join("")}</select>
    </label>
    <button type="button" class="chat-option-row" id="optSearch">
      <span>${icon("search")}<span>Поиск в чате</span></span>
    </button>
    <div class="chat-option-section">
      <div class="chat-option-section-title">Фон чата</div>
      <div class="chat-bg-control">
        <div class="chat-bg-preview${backgroundUrl ? "" : " empty"}" id="chatBgPreview"${backgroundUrl ? ` style="background-image:url('${backgroundUrl}')"` : ""}>${backgroundUrl ? "" : icon("image")}</div>
        <div class="chat-bg-copy">
          <div class="chat-bg-title" id="chatBgTitle">${backgroundUrl ? "Свой фон" : "Стандартный фон"}</div>
          <div class="chat-bg-sub">Виден только вам</div>
        </div>
      </div>
      <div class="chat-bg-actions">
        <button type="button" class="chat-bg-btn" id="chatBgUploadBtn">${icon("upload")}<span>Загрузить фон</span></button>
        <button type="button" class="chat-bg-btn danger${backgroundUrl ? "" : " hidden"}" id="chatBgResetBtn">${icon("trash")}<span>Сбросить</span></button>
      </div>
      <input type="file" id="chatBgInput" accept="image/jpeg,image/png,image/webp,image/gif" hidden>
    </div>
    <div class="chat-option-section" id="scheduledSection">
      <div class="chat-option-section-title">Отложенные сообщения</div>
      <div class="sessions-empty">Загрузка...</div>
    </div>
  `;
  chatOptionsModal.classList.remove("hidden");
  document.getElementById("optPin").onclick = () => {
    toggleChatPref("pinned", key);
    openChatOptions();
  };
  document.getElementById("optNotify").onclick = () => {
    cycleChatNotify(key);
    openChatOptions();
  };
  document.getElementById("optArchive").onclick = () => {
    const nowArchived = toggleChatArchive(key);
    showToast(nowArchived ? "Чат в архиве" : "Чат возвращён из архива");
    chatOptionsModal.classList.add("hidden");
  };
  document.getElementById("optSearch").onclick = () => {
    chatOptionsModal.classList.add("hidden");
    openChatSearch();
  };
  const bgInput = document.getElementById("chatBgInput");
  const bgUploadBtn = document.getElementById("chatBgUploadBtn");
  if(bgUploadBtn && bgInput){
    bgUploadBtn.onclick = () => bgInput.click();
    bgInput.onchange = () => {
      const file = bgInput.files && bgInput.files[0];
      bgInput.value = "";
      uploadChatBackground(file, key);
    };
  }
  const bgResetBtn = document.getElementById("chatBgResetBtn");
  if(bgResetBtn) bgResetBtn.onclick = () => resetChatBackground(key);
  const select = document.getElementById("optAutoDelete");
  if(select){
    select.value = String(currentAutoDeleteSeconds || 0);
    select.onchange = async () => {
      const ttl = parseInt(select.value, 10) || 0;
      try{
        await apiFetch(`/api/chats/${encodeURIComponent(apiKey)}/settings`, { method: "PATCH", body: JSON.stringify({ autoDeleteSeconds: ttl }) });
        currentAutoDeleteSeconds = ttl;
        showToast(ttl ? "Автоудаление включено" : "Автоудаление выключено");
      }catch(err){
        showToast(err.message);
        select.value = String(currentAutoDeleteSeconds || 0);
      }
    };
  }
  try{
    const [settings, rows] = await Promise.all([
      apiFetch(`/api/chats/${encodeURIComponent(apiKey)}/settings`),
      apiFetch("/api/scheduled"),
    ]);
    if(activeChatKey !== key || chatOptionsModal.classList.contains("hidden")) return;
    currentAutoDeleteSeconds = settings.autoDeleteSeconds || 0;
    if(select) select.value = String(currentAutoDeleteSeconds);
    chatBackgrounds[key] = settings.backgroundUrl || null;
    chatBackgroundLoaded.add(key);
    if(activeChatKey === key) applyChatBackground(chatBackgrounds[key]);
    updateChatBackgroundControls(key);
    renderScheduledSection((rows || []).filter(s => s.chatKey === apiKey));
  }catch(e){}
}

if(document.getElementById("closeChatOptionsBtn")){
  document.getElementById("closeChatOptionsBtn").onclick = () => chatOptionsModal.classList.add("hidden");
}
if(chatOptionsModal){
  chatOptionsModal.addEventListener("click", e => { if(e.target === chatOptionsModal) chatOptionsModal.classList.add("hidden"); });
}

/* ===================== ОТЛОЖЕННАЯ ОТПРАВКА ===================== */
const scheduleModal = document.getElementById("scheduleModal");
const scheduleDateInput = document.getElementById("scheduleDate");
let scheduleDraft = null;

function toLocalDateTimeValue(date){
  const pad = n => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function openScheduleModal(){
  if(!scheduleModal || !activeChat) return;
  const input = document.getElementById("msgInput");
  const text = input ? input.value.trim() : "";
  if(!text){ showToast("Сначала введите текст сообщения"); return; }
  scheduleDraft = { text, replyTo: replyingTo ? replyingTo.id : null };
  const preview = document.getElementById("schedulePreview");
  if(preview) preview.textContent = text.length > 200 ? text.slice(0, 200) + "…" : text;
  if(scheduleDateInput) scheduleDateInput.value = toLocalDateTimeValue(new Date(Date.now() + 10 * 60000));
  const error = document.getElementById("scheduleError");
  if(error) error.textContent = "";
  scheduleModal.classList.remove("hidden");
}

async function confirmSchedule(){
  if(!scheduleDraft || !activeChat || !scheduleDateInput) return;
  const error = document.getElementById("scheduleError");
  const when = scheduleDateInput.value ? new Date(scheduleDateInput.value).getTime() : NaN;
  if(!Number.isFinite(when)){ if(error) error.textContent = "Выберите дату и время"; return; }
  const now = Date.now();
  if(when < now + 5000 || when > now + 30 * 86400000){
    if(error) error.textContent = "Выберите время от 5 секунд до 30 дней";
    return;
  }
  try{
    await apiFetch("/api/scheduled", {
      method: "POST",
      body: JSON.stringify({
        chatKey: serverChatKey(),
        text: scheduleDraft.text,
        type: "text",
        replyTo: scheduleDraft.replyTo,
        sendAt: when,
      }),
    });
    const input = document.getElementById("msgInput");
    if(input){ input.value = ""; autoGrowInput(input); }
    setDraft(activeChatKey, "");
    cancelReply();
    scheduleModal.classList.add("hidden");
    scheduleDraft = null;
    showToast("Сообщение запланировано");
  }catch(err){
    if(error) error.textContent = err.message;
  }
}

if(scheduleDateInput){
  scheduleDateInput.min = toLocalDateTimeValue(new Date());
}
if(document.getElementById("closeScheduleBtn")){
  document.getElementById("closeScheduleBtn").onclick = () => scheduleModal.classList.add("hidden");
}
if(document.getElementById("confirmScheduleBtn")){
  document.getElementById("confirmScheduleBtn").onclick = confirmSchedule;
}
const scheduleQuick = document.getElementById("scheduleQuick");
if(scheduleQuick){
  scheduleQuick.querySelectorAll("button[data-min]").forEach(btn => {
    btn.onclick = () => {
      const mins = parseInt(btn.dataset.min, 10) || 10;
      if(scheduleDateInput) scheduleDateInput.value = toLocalDateTimeValue(new Date(Date.now() + mins * 60000));
    };
  });
}
if(scheduleModal){
  scheduleModal.addEventListener("click", e => { if(e.target === scheduleModal) scheduleModal.classList.add("hidden"); });
}

/* ===================== ПОИСК В ЧАТЕ ===================== */
const chatSearchModal = document.getElementById("chatSearchModal");
const chatSearchInput = document.getElementById("chatSearchInput");
const chatSearchResults = document.getElementById("chatSearchResults");
let chatSearchTimer = null;

function openChatSearch(){
  if(!chatSearchModal || !activeChat) return;
  chatSearchInput.value = "";
  chatSearchResults.innerHTML = "";
  chatSearchModal.classList.remove("hidden");
  chatSearchInput.focus();
}

async function runChatSearch(){
  const q = chatSearchInput.value.trim();
  if(q.length < 2){
    chatSearchResults.innerHTML = `<div class="sessions-empty">Введите минимум 2 символа</div>`;
    return;
  }
  chatSearchResults.innerHTML = `<div class="sessions-empty">Поиск...</div>`;
  try{
    const rows = await apiFetch("/api/search/messages?" + pinQuery() + "&q=" + encodeURIComponent(q));
    if(!rows.length){
      chatSearchResults.innerHTML = `<div class="sessions-empty">Ничего не найдено</div>`;
      return;
    }
    chatSearchResults.innerHTML = rows.map(m => `
      <button type="button" class="chat-search-item" data-id="${m.id}">
        <span class="chat-search-author">${escapeHtml(m.from === currentUser.id ? "Вы" : (m.fromName || "Участник"))}</span>
        <span class="chat-search-text">${escapeHtml(m.text || "")}</span>
        <span class="chat-search-time">${fmtTime(m.createdAt)}</span>
      </button>
    `).join("");
    chatSearchResults.querySelectorAll(".chat-search-item").forEach(btn => {
      btn.onclick = () => {
        chatSearchModal.classList.add("hidden");
        scrollToMessage(parseInt(btn.dataset.id, 10));
      };
    });
  }catch(err){
    chatSearchResults.innerHTML = `<div class="sessions-empty">${escapeHtml(err.message)}</div>`;
  }
}

if(chatSearchInput){
  chatSearchInput.addEventListener("input", () => {
    clearTimeout(chatSearchTimer);
    chatSearchTimer = setTimeout(runChatSearch, 300);
  });
  chatSearchInput.addEventListener("keydown", e => {
    if(e.key === "Enter"){
      e.preventDefault();
      clearTimeout(chatSearchTimer);
      runChatSearch();
    }
  });
}
if(document.getElementById("closeChatSearchBtn")){
  document.getElementById("closeChatSearchBtn").onclick = () => chatSearchModal.classList.add("hidden");
}
if(chatSearchModal){
  chatSearchModal.addEventListener("click", e => { if(e.target === chatSearchModal) chatSearchModal.classList.add("hidden"); });
}

/* ===================== ПЕРЕСЫЛКА ===================== */
const forwardModal = document.getElementById("forwardModal");
const forwardList = document.getElementById("forwardList");
const forwardErrorEl = document.getElementById("forwardError");

function forwardMessage(id){
  const msg = findMessageById(id);
  if(!msg || msg.deleted) return;
  activeForwardMessage = msg;
  forwardErrorEl.textContent = "";
  const items = conversations
    .filter(c => c.type === "group" || !c.isBot)
    .map(c => `<button type="button" class="forward-item" data-key="${escapeHtml(c.key)}">
      <span class="forward-item-name">${escapeHtml(c.displayName || "")}</span>
      <span class="forward-item-type">${c.type === "group" ? "Группа" : "Личный чат"}</span>
    </button>`).join("");
  forwardList.innerHTML = items || `<div class="sessions-empty">Нет доступных чатов</div>`;
  forwardList.querySelectorAll(".forward-item").forEach(btn => {
    btn.onclick = () => doForward(btn.dataset.key);
  });
  forwardModal.classList.remove("hidden");
}

async function doForward(key){
  if(!activeForwardMessage) return;
  const conv = conversations.find(c => c.key === key);
  if(!conv) return;
  try{
    const payload = conv.type === "group" ? { groupId: conv.id } : { to: conv.id };
    await apiFetch(`/api/messages/${activeForwardMessage.id}/forward`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    forwardModal.classList.add("hidden");
    activeForwardMessage = null;
    showToast("Сообщение переслано");
  }catch(err){
    forwardErrorEl.textContent = err.message;
  }
}

if(document.getElementById("closeForwardBtn")){
  document.getElementById("closeForwardBtn").onclick = () => forwardModal.classList.add("hidden");
}
if(forwardModal){
  forwardModal.addEventListener("click", e => { if(e.target === forwardModal) forwardModal.classList.add("hidden"); });
}

/* ===================== КНОПКИ БОТА ===================== */
async function pressBotButton(messageId, data){
  try{
    const res = await apiFetch(`/api/messages/${messageId}/press`, {
      method: "POST",
      body: JSON.stringify({ data }),
    });
    if(res && res.toast) showToast(res.toast);
  }catch(err){
    showToast(err.message);
  }
}

/* ===================== ГОЛОСОВЫЕ СООБЩЕНИЯ ===================== */
function recordingSupported(){
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
}

async function toggleVoiceRecording(){
  if(recording) return stopVoiceRecording();
  if(!recordingSupported()){
    showToast("Запись голоса не поддерживается браузером");
    return;
  }
  try{
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
    const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    recordingChunks = [];
    recording = { rec, stream, startedAt: Date.now(), timer: null };

    rec.ondataavailable = e => { if(e.data && e.data.size) recordingChunks.push(e.data); };
    rec.onstop = async () => {
      clearInterval(recording ? recording.timer : null);
      stream.getTracks().forEach(t => t.stop());
      const chunks = recordingChunks.slice();
      const elapsed = Date.now() - (recording ? recording.startedAt : Date.now());
      recording = null;
      recordingChunks = [];
      updateRecordingUi(false);
      if(!chunks.length || elapsed < 500) return;
      const blob = new Blob(chunks, { type: mime || "audio/webm" });
      await openVoiceDraft(blob, mime || blob.type || "audio/webm");
    };
    rec.start();
    updateRecordingUi(true);
  }catch(err){
    showToast("Нет доступа к микрофону: " + err.message);
    recording = null;
  }
}

function updateRecordingUi(active){
  const bar = document.getElementById("recordingBar");
  const btn = document.getElementById("micBtn");
  if(btn){
    btn.classList.toggle("recording", !!active);
    btn.innerHTML = icon(active ? "micOff" : "mic");
    btn.title = active ? "Остановить запись" : "Голосовое сообщение";
  }
  if(!bar) return;
  bar.classList.toggle("hidden", !active);
  if(active && recording){
    const timeEl = document.getElementById("recordingTime");
    const tick = () => {
      if(!recording || !timeEl) return;
      const sec = Math.floor((Date.now() - recording.startedAt) / 1000);
      timeEl.textContent = Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
    };
    tick();
    recording.timer = setInterval(tick, 500);
  }
}

function stopVoiceRecording(){
  if(!recording) return;
  try{
    recording.rec.stop();
  }catch(e){
    recording = null;
    updateRecordingUi(false);
  }
}

async function sendVoiceMessage(file, meta){
  if(!activeChat) return;
  try{
    const formData = new FormData();
    formData.append("file", file);
    const uploaded = await apiUpload("/api/upload/media", formData);
    socket.emit("send_message", Object.assign({
      type: "audio",
      mediaUrl: uploaded.url,
      mediaName: uploaded.name || "Голосовое сообщение",
      mediaMeta: normalizeMediaMeta(Object.assign({voice:true},meta||{})),
      text: "",
    }, isGroupChat() ? { groupId: activeChat.id } : { to: activeChat.id }));
    playMessageSentSound();
  }catch(err){
    showToast("Не удалось отправить голосовое: " + err.message);
  }
}

function normalizeMediaMeta(value){
  if(!value || typeof value !== "object") return null;
  const out={};
  if(value.voice) out.voice=true;
  if(Number.isFinite(Number(value.duration))) out.duration=Math.max(0,Number(value.duration));
  if(Array.isArray(value.peaks)) out.peaks=value.peaks.slice(0,128).map(p=>Math.max(0,Math.min(1,Number(p)||0)));
  if(Array.isArray(value.files)) out.files=value.files.slice(0,100);
  return Object.keys(out).length?out:null;
}

async function buildVoicePeaks(blob){
  try{
    const ctx=getAudioCtx();
    if(!ctx) return [];
    const arr=await blob.arrayBuffer();
    const decoded=await ctx.decodeAudioData(arr.slice(0));
    const data=decoded.getChannelData(0);
    const count=56;
    const block=Math.max(1,Math.floor(data.length/count));
    const peaks=[];
    for(let i=0;i<count;i++){
      let sum=0;
      const start=i*block;
      const end=Math.min(start+block,data.length);
      for(let j=start;j<end;j+=32) sum+=Math.abs(data[j]||0);
      peaks.push(Math.max(.05,Math.min(1,sum/Math.max(1,(end-start)/32)*3)));
    }
    return peaks;
  }catch(e){ return Array.from({length:56},()=>.12+Math.random()*.25); }
}

async function openVoiceDraft(blob,mime){
  const file=new File([blob],"voice-"+Date.now()+".webm",{type:mime||blob.type||"audio/webm"});
  let duration=0;
  const url=URL.createObjectURL(blob);
  const probe=new Audio(url);
  await new Promise(resolve=>{probe.onloadedmetadata=resolve;probe.onerror=resolve;setTimeout(resolve,1500);});
  duration=Number.isFinite(probe.duration)?probe.duration:0;
  const peaks=await buildVoicePeaks(blob);
  voiceDraft={blob,file,url,duration,peaks,start:0,end:duration||0};

  const preview=document.getElementById("attachPreview");
  if(preview){
    preview.classList.remove("hidden");
    preview.innerHTML=`<div class="voice-editor">
      <canvas id="voiceDraftCanvas" class="voice-editor-canvas" height="54"></canvas>
      <div class="voice-trim"><span id="voiceTrimStart">0:00</span><input id="voiceTrimRange" type="range" min="0" max="100" value="100"><span id="voiceTrimEnd">${duration?fmtDuration(duration):"0:00"}</span></div>
      <div class="voice-speed-list"><button type="button" data-vspeed="0.75">0.75×</button><button type="button" data-vspeed="1" class="active">1×</button><button type="button" data-vspeed="1.25">1.25×</button><button type="button" data-vspeed="1.5">1.5×</button><button type="button" data-vspeed="2">2×</button></div>
      <div class="media-editor-tools"><button type="button" onclick="previewVoiceDraft()">Прослушать</button><button type="button" onclick="confirmVoiceDraft()">Отправить</button><button type="button" onclick="cancelAttachment()">Отменить</button></div>
    </div>`;
    drawVoiceDraftCanvas();
    const trim=document.getElementById("voiceTrimRange");
    if(trim) trim.oninput=()=>{voiceDraft.end=duration*(Number(trim.value)/100);const el=document.getElementById("voiceTrimEnd");if(el)el.textContent=fmtDuration(voiceDraft.end);drawVoiceDraftCanvas();};
    document.querySelectorAll("[data-vspeed]").forEach(b=>b.onclick=()=>{document.querySelectorAll("[data-vspeed]").forEach(x=>x.classList.remove("active"));b.classList.add("active");voiceDraft.speed=Number(b.dataset.vspeed);});
  }
}

function fmtDuration(sec){
  sec=Math.max(0,Math.floor(sec||0));
  return Math.floor(sec/60)+":"+String(sec%60).padStart(2,"0");
}

function drawVoiceDraftCanvas(){
  if(!voiceDraft) return;
  const canvas=document.getElementById("voiceDraftCanvas");
  if(!canvas)return;
  const ctx=canvas.getContext("2d");
  const dpr=devicePixelRatio||1;
  const w=canvas.clientWidth||canvas.parentElement?.clientWidth||420;
  canvas.width=w*dpr;canvas.height=54*dpr;ctx.scale(dpr,dpr);
  ctx.clearRect(0,0,w,54);
  const grad=ctx.createLinearGradient(0,0,w,0);grad.addColorStop(0,"var(--accent)");grad.addColorStop(.5,"var(--accent-2)");grad.addColorStop(1,"var(--accent-light)");
  ctx.strokeStyle=grad;ctx.lineWidth=2;ctx.shadowColor="var(--accent-light)";ctx.shadowBlur=7;
  const peaks=voiceDraft.peaks||[];
  const gap=w/Math.max(1,peaks.length);
  for(let i=0;i<peaks.length;i++){const h=4+peaks[i]*38;ctx.beginPath();ctx.moveTo(i*gap+gap/2,27-h/2);ctx.lineTo(i*gap+gap/2,27+h/2);ctx.stroke();}
}

let voicePreviewAudio=null;
function previewVoiceDraft(){
  if(!voiceDraft)return;
  if(voicePreviewAudio){voicePreviewAudio.pause();voicePreviewAudio=null;}
  voicePreviewAudio=new Audio(voiceDraft.url);
  voicePreviewAudio.playbackRate=voiceDraft.speed||1;
  voicePreviewAudio.currentTime=voiceDraft.start||0;
  voicePreviewAudio.play().catch(()=>{});
  const end=voiceDraft.end||voicePreviewAudio.duration;
  const timer=setInterval(()=>{if(voicePreviewAudio.currentTime>=end){voicePreviewAudio.pause();clearInterval(timer);}},50);
}

function confirmVoiceDraft(){
  if(!voiceDraft)return;
  const meta={duration:voiceDraft.end||voiceDraft.duration,peaks:voiceDraft.peaks};
  sendVoiceMessage(voiceDraft.file,meta);
  cancelAttachment();
}

window.toggleReactionPicker = toggleReactionPicker;
window.reactToMessage = reactToMessage;
window.votePoll = votePoll;
window.pinMessage = pinMessage;
window.forwardMessage = forwardMessage;

/* ===================== GROUPS UI ===================== */
const createGroupModal = document.getElementById("createGroupModal");
const addMembersModal = document.getElementById("addMembersModal");
const groupInfoModal = document.getElementById("groupInfoModal");

let allUsersCache = null;
let groupPickerSelected = new Set();
let addMembersSelected = new Set();
let addMembersGroupId = null;
let addMembersAvailable = [];

function userAvatarEl(user){
  const div = document.createElement("div");
  div.className = "picker-avatar";
  if(user.avatarUrl){
    div.innerHTML = `<img src="${user.avatarUrl}" alt="">`;
  } else {
    div.style.background = user.color || "#888";
    div.textContent = initials(user.displayName || "");
  }
  return div;
}

function renderUserPicker(container, users, selected, filter, onChange){
  container.innerHTML = "";
  const q = (filter || "").trim().toLowerCase();
  const list = users.filter(u =>
    !q ||
    (u.displayName || "").toLowerCase().includes(q) ||
    (u.username || "").toLowerCase().includes(q)
  );
  if(list.length === 0){
    container.innerHTML = `<div class="picker-empty">Никого не найдено</div>`;
    return;
  }
  list.forEach(u=>{
    const row = document.createElement("div");
    row.className = "picker-item" + (selected.has(u.id) ? " checked" : "");

    row.appendChild(userAvatarEl(u));

    const name = document.createElement("div");
    name.className = "picker-name";
    name.textContent = u.displayName + (u.username ? "  @" + u.username : "");
    row.appendChild(name);

    const check = document.createElement("div");
    check.className = "picker-check";
    check.innerHTML = selected.has(u.id) ? icon("check") : "";
    row.appendChild(check);

    row.onclick = () => {
      if(selected.has(u.id)) selected.delete(u.id); else selected.add(u.id);
      renderUserPicker(container, users, selected, filter, onChange);
      if(onChange) onChange();
    };
    container.appendChild(row);
  });
}

async function ensureAllUsers(){
  if(!allUsersCache){
    allUsersCache = await apiFetch("/api/users/all");
  }
  return allUsersCache;
}

function updateCreateGroupHint(){
  const hint = document.getElementById("groupSelectedHint");
  if(hint){
    hint.textContent = groupPickerSelected.size
      ? `Выбрано участников: ${groupPickerSelected.size}`
      : "Выберите хотя бы одного участника";
  }
}

document.getElementById("newGroupBtn").onclick = async () => {
  allUsersCache = null;
  groupPickerSelected = new Set();
  document.getElementById("createGroupError").textContent = "";
  document.getElementById("groupNameInput").value = "";
  document.getElementById("groupMemberSearch").value = "";

  const listEl = document.getElementById("groupMemberList");
  listEl.innerHTML = `<div class="picker-empty">Загрузка...</div>`;
  createGroupModal.classList.remove("hidden");
  updateCreateGroupHint();

  try{
    const users = await ensureAllUsers();
    if(createGroupModal.classList.contains("hidden")) return;
    renderUserPicker(listEl, users, groupPickerSelected, "", updateCreateGroupHint);
  }catch(e){
    listEl.innerHTML = `<div class="picker-empty">Не удалось загрузить список</div>`;
  }
  document.getElementById("groupNameInput").focus();
};

document.getElementById("closeCreateGroupBtn").onclick = () => createGroupModal.classList.add("hidden");
createGroupModal.addEventListener("click", e => { if(e.target === createGroupModal) createGroupModal.classList.add("hidden"); });

document.getElementById("groupMemberSearch").addEventListener("input", async e => {
  try{
    const users = await ensureAllUsers();
    renderUserPicker(document.getElementById("groupMemberList"), users, groupPickerSelected, e.target.value, updateCreateGroupHint);
  }catch(err){}
});

document.getElementById("createGroupForm").addEventListener("submit", async e => {
  e.preventDefault();
  const errEl = document.getElementById("createGroupError");
  errEl.textContent = "";

  const name = document.getElementById("groupNameInput").value.trim();
  if(!name){ errEl.textContent = "Введите название группы"; return; }
  if(groupPickerSelected.size === 0){ errEl.textContent = "Выберите хотя бы одного участника"; return; }

  const btn = e.target.querySelector("button[type=submit]");
  if(btn){ btn.disabled = true; btn.textContent = "Создаём..."; }

  try{
    const group = await apiFetch("/api/groups", {
      method: "POST",
      body: JSON.stringify({ name, memberIds: [...groupPickerSelected] }),
    });
    createGroupModal.classList.add("hidden");
    allUsersCache = null;
    await loadConversations();

    const conv = conversations.find(c => c.type === "group" && c.id === group.id)
      || Object.assign({}, group, { type: "group", key: chatKey("group", group.id) });
    openChat(conv);
  }catch(err){
    errEl.textContent = err.message;
  }finally{
    if(btn){ btn.disabled = false; btn.textContent = "Создать группу"; }
  }
});

/* ---------- Информация о группе ---------- */
function openGroupInfo(){
  if(!isGroupChat()) return;
  groupInfoModal.classList.remove("hidden");
  renderGroupInfo();
}
document.getElementById("closeGroupInfoBtn").onclick = () => groupInfoModal.classList.add("hidden");
groupInfoModal.addEventListener("click", e => { if(e.target === groupInfoModal) groupInfoModal.classList.add("hidden"); });

function renderGroupInfo(){
  const body = document.getElementById("groupInfoBody");
  if(!body || !isGroupChat()) return;

  const g = activeChat;
  const members = g.members || [];
  const mine = members.find(m => m.id === currentUser.id);
  const iAmOwner = !!g.isOwner || (mine && mine.role === "owner");

  body.innerHTML = `
    <div class="group-info-head">
      <div class="group-info-avatar" id="groupInfoAvatar"></div>
      <div style="min-width:0;">
        <div class="group-info-title">${escapeHtml(g.displayName || "")}</div>
        <div class="group-info-sub">Участников: ${members.length || g.membersCount || 0}</div>
      </div>
    </div>
    <div class="group-info-actions">
      ${iAmOwner
        ? `<label class="upload-btn">Сменить аватарку<input type="file" id="groupAvatarInput" accept="image/*" hidden></label>
           <button id="renameGroupBtn">Переименовать</button>`
        : ""}
      <button id="addGroupMembersBtn">Добавить участников</button>
    </div>
    <div id="groupMembersList"></div>
    <hr class="modal-divider">
    <div class="group-info-actions">
      ${iAmOwner
        ? `<button class="danger" id="deleteGroupBtn">Удалить группу</button>`
        : `<button class="danger" id="leaveGroupBtn">Покинуть группу</button>`}
    </div>
  `;

  setAvatarBg(document.getElementById("groupInfoAvatar"), g);

  const listEl = document.getElementById("groupMembersList");
  if(members.length === 0){
    listEl.innerHTML = `<div class="hint">Список участников недоступен</div>`;
  }
  members.forEach(m=>{
    const row = document.createElement("div");
    row.className = "group-member-row";

    const av = document.createElement("div");
    av.className = "avatar";
    setAvatarBg(av, m);

    const nm = document.createElement("div");
    nm.className = "member-name";
    nm.textContent = m.displayName + (m.id === currentUser.id ? " (вы)" : "");

    const role = document.createElement("div");
    role.className = "member-role";
    role.textContent = m.role === "owner" ? "владелец" : "";

    row.appendChild(av);
    row.appendChild(nm);
    row.appendChild(role);

    if(iAmOwner && m.role !== "owner"){
      const rm = document.createElement("button");
      rm.className = "remove-member";
      rm.title = "Удалить из группы";
      rm.textContent = "";
      rm.innerHTML = icon("x");
      rm.onclick = () => removeGroupMember(m.id, m.displayName);
      row.appendChild(rm);
    }
    listEl.appendChild(row);
  });

  if(iAmOwner){
    document.getElementById("groupAvatarInput").addEventListener("change", uploadGroupAvatar);
    document.getElementById("renameGroupBtn").onclick = renameGroup;
    document.getElementById("deleteGroupBtn").onclick = deleteGroup;
  } else {
    document.getElementById("leaveGroupBtn").onclick = leaveGroup;
  }
  document.getElementById("addGroupMembersBtn").onclick = openAddMembers;
}

async function uploadGroupAvatar(e){
  const file = e.target.files[0];
  if(!file || !isGroupChat()) return;
  try{
    const formData = new FormData();
    formData.append("avatar", file);
    await apiUpload(`/api/groups/${activeChat.id}/avatar`, formData);
    await refreshActiveGroup();
    loadConversations();
  }catch(err){
    alert("Не удалось загрузить аватарку группы: " + err.message);
  }
}

async function renameGroup(){
  if(!isGroupChat()) return;
  const name = prompt("Название группы:", activeChat.displayName || "");
  if(name === null) return;
  const trimmed = name.trim();
  if(!trimmed) return;
  try{
    await apiFetch(`/api/groups/${activeChat.id}`, { method: "PUT", body: JSON.stringify({ name: trimmed }) });
    activeChat.displayName = trimmed;
    updateGroupHeader();
    renderGroupInfo();
    loadConversations();
  }catch(err){
    alert("Не удалось переименовать группу: " + err.message);
  }
}

async function deleteGroup(){
  if(!isGroupChat()) return;
  if(!confirm(`Удалить группу «${activeChat.displayName}» со всеми сообщениями?`)) return;
  try{
    await apiFetch(`/api/groups/${activeChat.id}`, { method: "DELETE" });
    groupInfoModal.classList.add("hidden");
    closeChatView();
    loadConversations();
  }catch(err){
    alert("Не удалось удалить группу: " + err.message);
  }
}

async function leaveGroup(){
  if(!isGroupChat()) return;
  if(!confirm(`Покинуть группу «${activeChat.displayName}»?`)) return;
  try{
    await apiFetch(`/api/groups/${activeChat.id}/members/${currentUser.id}`, { method: "DELETE" });
    groupInfoModal.classList.add("hidden");
    closeChatView();
    loadConversations();
  }catch(err){
    alert("Не удалось покинуть группу: " + err.message);
  }
}

async function removeGroupMember(userId, name){
  if(!isGroupChat()) return;
  if(!confirm(`Удалить ${name} из группы?`)) return;
  try{
    await apiFetch(`/api/groups/${activeChat.id}/members/${userId}`, { method: "DELETE" });
    await refreshActiveGroup();
    renderGroupInfo();
    loadConversations();
  }catch(err){
    alert("Не удалось удалить участника: " + err.message);
  }
}

/* ---------- Добавление участников ---------- */
function openAddMembers(){
  if(!isGroupChat()) return;
  allUsersCache = null;
  addMembersGroupId = activeChat.id;
  addMembersSelected = new Set();
  addMembersAvailable = [];
  document.getElementById("addMembersError").textContent = "";
  document.getElementById("addMemberSearch").value = "";

  const listEl = document.getElementById("addMemberList");
  listEl.innerHTML = `<div class="picker-empty">Загрузка...</div>`;
  addMembersModal.classList.remove("hidden");

  ensureAllUsers().then(users => {
    if(addMembersModal.classList.contains("hidden")) return;
    const memberIds = new Set((activeChat.members || []).map(m => m.id));
    addMembersAvailable = users.filter(u => !memberIds.has(u.id));
    renderUserPicker(listEl, addMembersAvailable, addMembersSelected, "", null);
  }).catch(()=>{
    listEl.innerHTML = `<div class="picker-empty">Не удалось загрузить список</div>`;
  });
}

document.getElementById("closeAddMembersBtn").onclick = () => addMembersModal.classList.add("hidden");
addMembersModal.addEventListener("click", e => { if(e.target === addMembersModal) addMembersModal.classList.add("hidden"); });

document.getElementById("addMemberSearch").addEventListener("input", e => {
  renderUserPicker(
    document.getElementById("addMemberList"),
    addMembersAvailable,
    addMembersSelected,
    e.target.value,
    null
  );
});

document.getElementById("confirmAddMembersBtn").onclick = async () => {
  const errEl = document.getElementById("addMembersError");
  errEl.textContent = "";
  if(!addMembersGroupId) return;
  if(addMembersSelected.size === 0){ errEl.textContent = "Выберите хотя бы одного участника"; return; }

  const btn = document.getElementById("confirmAddMembersBtn");
  btn.disabled = true;
  btn.textContent = "Добавляем...";
  try{
    await apiFetch(`/api/groups/${addMembersGroupId}/members`, {
      method: "POST",
      body: JSON.stringify({ memberIds: [...addMembersSelected] }),
    });
    addMembersModal.classList.add("hidden");
    if(isGroupChat() && activeChat.id === addMembersGroupId){
      await refreshActiveGroup();
      renderGroupInfo();
    }
    loadConversations();
  }catch(err){
    errEl.textContent = err.message;
  }finally{
    btn.disabled = false;
    btn.textContent = "Добавить";
  }
};

/* ===================== PROFILE SETTINGS ===================== */
const settingsModal = document.getElementById("settingsModal");

function fillProfileForm(){
  document.getElementById("profileDisplayName").value = currentUser.displayName || "";
  document.getElementById("profileUsername").value = currentUser.username || "";
  document.getElementById("profileEmail").value = currentUser.email || "";
  document.getElementById("profileError").textContent = "";
  document.getElementById("profileSuccess").textContent = "";
}

document.getElementById("settingsBtn").onclick = () => {
  setAvatarBg(document.getElementById("avatarPreview"), currentUser);
  fillProfileForm();

  const impersonating = !!localStorage.getItem("adminToken");
  const deleteForm = document.getElementById("deleteAccountForm");
  const deleteHint = document.getElementById("deleteAccountHint");
  if(deleteForm) deleteForm.classList.toggle("hidden", impersonating);
  if(deleteHint){
    deleteHint.textContent = impersonating
      ? "Удаление аккаунта недоступно в режиме администратора."
      : "Аккаунт, переписка и созданные группы будут удалены безвозвратно.";
  }
  document.getElementById("deleteAccountError").textContent = "";

  fillSoundSettings();
  loadSessions();
  settingsModal.classList.remove("hidden");
};
document.getElementById("closeSettingsBtn").onclick = () => settingsModal.classList.add("hidden");
settingsModal.addEventListener("click", e => { if(e.target === settingsModal) settingsModal.classList.add("hidden"); });

/* Звуки и уведомления */
const soundToggle = document.getElementById("soundToggle");
const notificationToggle = document.getElementById("notificationToggle");
const notificationHint = document.getElementById("notificationHint");

function fillSoundSettings(){
  if(soundToggle) soundToggle.checked = soundEnabled();

  if(!notificationToggle) return;
  const supported = notificationsSupported();
  notificationToggle.disabled = !supported;
  notificationToggle.checked = supported && notificationsEnabled();

  if(notificationHint){
    if(!supported){
      notificationHint.textContent = "Этот браузер не поддерживает уведомления на рабочем столе.";
    }else if(Notification.permission === "denied"){
      notificationHint.textContent = "Уведомления заблокированы в настройках браузера — разрешите их для этого сайта.";
    }else{
      notificationHint.textContent = "Показывать уведомления, когда вкладка свёрнута или открыт другой чат.";
    }
  }
}

if(soundToggle){
  soundToggle.addEventListener("change", () => {
    localStorage.setItem(SOUND_PREF_KEY, soundToggle.checked ? "1" : "0");
    if(soundToggle.checked){
      unlockAudio();
      playMessageSound();
    }
  });
}

if(notificationToggle){
  notificationToggle.addEventListener("change", async () => {
    if(!notificationToggle.checked){
      localStorage.setItem(NOTIFY_PREF_KEY, "0");
      fillSoundSettings();
      return;
    }

    const result = await requestNotificationPermission();
    if(result === "granted"){
      localStorage.setItem(NOTIFY_PREF_KEY, "1");
      playNotificationSound();
      showDesktopNotification({
        title: "Уведомления включены",
        body: "Мы сообщим о новых сообщениях и звонках.",
        icon: "/icon.svg",
      });
    }else{
      localStorage.setItem(NOTIFY_PREF_KEY, "0");
      notificationToggle.checked = false;
    }
    fillSoundSettings();
  });
}

/* Прочитанные личные сообщения при возврате во вкладку */
document.addEventListener("visibilitychange", () => {
  if(document.hidden) return;
  updateTitleUnread();
  if(activeChat && activeChat.type === "user" && socket){
    socket.emit("mark_read", { from: activeChat.id });
    loadConversations();
  }
});

/* ===================== BOTS ===================== */
const botsModal = document.getElementById("botsModal");
const botsListEl = document.getElementById("botsList");
const botForm = document.getElementById("botForm");
const botNameInput = document.getElementById("botName");
const botDescriptionInput = document.getElementById("botDescription");
const botLanguageSelect = document.getElementById("botLanguage");
const botSourceInput = document.getElementById("botSource");
const botEnabledInput = document.getElementById("botEnabled");
const botApiEnabledInput = document.getElementById("botApiEnabled");
const botApiBox = document.getElementById("botApiBox");
const botApiTokenEl = document.getElementById("botApiToken");
const botApiHintEl = document.getElementById("botApiHint");
const reissueBotTokenBtn = document.getElementById("reissueBotTokenBtn");
const botErrorEl = document.getElementById("botError");
const botSuccessEl = document.getElementById("botSuccess");
const botLangNoteEl = document.getElementById("botLangNote");
const saveBotBtn = document.getElementById("saveBotBtn");
const restartBotBtn = document.getElementById("restartBotBtn");
const deleteBotBtn = document.getElementById("deleteBotBtn");

const BOT_LANGUAGE_NAMES = {
  javascript: "JavaScript",
  python: "Python 3",
  java: "Java",
  c: "C",
  cpp: "C++",
  csharp: "C#",
  bash: "Bash",
  ruby: "Ruby",
  php: "PHP",
};

let myBots = [];
let botLanguages = [];
let editingBotId = null;
let botSourceDirty = false;

function botLanguageLabel(id){
  const known = botLanguages.find(l => l.id === id);
  return (known && known.label) || BOT_LANGUAGE_NAMES[id] || id || "неизвестный язык";
}

function updateBotHeader(){
  if(!activeChat || !activeChat.isBot) return;
  const el = document.getElementById("headerStatus");
  if(el){
    el.textContent = "Бот · " + botLanguageLabel(activeChat.botLanguage);
    el.classList.add("bot");
  }
}

function updateBotLangNote(){
  if(!botLangNoteEl) return;
  const lang = botLanguages.find(l => l.id === botLanguageSelect.value);
  if(!lang){
    botLangNoteEl.textContent = "";
    return;
  }
  botLangNoteEl.textContent = lang.available ? "Язык доступен на сервере" : "Язык не установлен на сервере";
  botLangNoteEl.classList.toggle("unavailable", !lang.available);
}

function renderBotLanguageOptions(selected){
  botLanguageSelect.innerHTML = "";
  if(!botLanguages.length){
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "Языки недоступны";
    botLanguageSelect.appendChild(opt);
    botLanguageSelect.disabled = true;
    updateBotLangNote();
    return;
  }
  botLanguageSelect.disabled = false;
  botLanguages.forEach(lang => {
    const opt = document.createElement("option");
    opt.value = lang.id;
    opt.textContent = lang.label + (lang.available ? "" : " (не установлен)");
    botLanguageSelect.appendChild(opt);
  });
  if(selected) botLanguageSelect.value = selected;
  updateBotLangNote();
}

function renderBotsList(){
  botsListEl.innerHTML = "";
  if(!myBots.length){
    botsListEl.innerHTML = `<div class="sessions-empty">У вас пока нет ботов</div>`;
    return;
  }
  myBots.forEach(bot => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "bot-item" + (bot.id === editingBotId ? " active" : "");
    item.innerHTML = `
      <span class="bot-item-dot" style="background:${escapeHtml(bot.color || "#4a9eff")}"></span>
      <span class="bot-item-info">
        <span class="bot-item-name">${escapeHtml(bot.name)}</span>
        <span class="bot-item-meta">${escapeHtml(botLanguageLabel(bot.language))}${bot.enabled ? "" : " · выключен"}</span>
      </span>`;
    item.onclick = () => selectBot(bot.id);
    botsListEl.appendChild(item);
  });
}

async function loadBotLanguages(){
  try{
    botLanguages = await apiFetch("/api/bots/languages");
  }catch(e){
    botLanguages = [];
    botErrorEl.textContent = e.message;
  }
  renderBotLanguageOptions(botLanguageSelect.value);
}

async function loadMyBots(){
  try{
    myBots = await apiFetch("/api/bots");
  }catch(e){
    myBots = [];
    botErrorEl.textContent = e.message;
  }
  renderBotsList();
}

function botApiBaseUrl(){
  if(location.protocol === "file:") return "http://localhost:3000";
  return location.origin;
}

function renderBotApiBox(bot){
  const box = document.getElementById("botApiBox");
  if(!box) return;
  const enabled = !!(bot && bot.apiEnabled);
  box.classList.toggle("hidden", !enabled);
  if(!enabled){
    const tokenEl = document.getElementById("botApiToken");
    const hintEl = document.getElementById("botApiHint");
    if(tokenEl) tokenEl.textContent = "";
    if(hintEl) hintEl.textContent = "";
    return;
  }
  const tokenEl = document.getElementById("botApiToken");
  const hintEl = document.getElementById("botApiHint");
  if(tokenEl) tokenEl.textContent = bot.token || "";
  if(hintEl){
    hintEl.innerHTML =
      "API: <b>" + escapeHtml(botApiBaseUrl()) + "/bot&lt;TOKEN&gt;/&lt;method&gt;</b><br>" +
      "getUpdates, sendMessage, editMessageText, deleteMessage, sendChatAction, answerCallbackQuery.<br>" +
      "chat_id — ваш id: <b>" + currentUser.id + "</b>";
  }
}

function startNewBot(){
  editingBotId = null;
  botNameInput.value = "";
  botDescriptionInput.value = "";
  botEnabledInput.checked = true;
  const apiCheck = document.getElementById("botApiEnabled");
  if(apiCheck) apiCheck.checked = false;
  renderBotApiBox(null);
  const first = botLanguages.find(l => l.available) || botLanguages[0];
  renderBotLanguageOptions(first ? first.id : "");
  botSourceInput.value = first ? first.example : "";
  botSourceDirty = false;
  if(saveBotBtn) saveBotBtn.textContent = "Создать";
  if(restartBotBtn) restartBotBtn.disabled = true;
  if(deleteBotBtn) deleteBotBtn.disabled = true;
  botErrorEl.textContent = "";
  botSuccessEl.textContent = "";
  renderBotsList();
  updateBotLangNote();
  if(botNameInput) botNameInput.focus();
}

function selectBot(id){
  const bot = myBots.find(b => b.id === id);
  if(!bot){
    startNewBot();
    return;
  }
  editingBotId = bot.id;
  botNameInput.value = bot.name || "";
  botDescriptionInput.value = bot.description || "";
  renderBotLanguageOptions(bot.language);
  if(bot.language && !botLanguages.some(l => l.id === bot.language)){
    const opt = document.createElement("option");
    opt.value = bot.language;
    opt.textContent = botLanguageLabel(bot.language) + " (не установлен)";
    botLanguageSelect.appendChild(opt);
    botLanguageSelect.value = bot.language;
  }
  botSourceInput.value = bot.source || "";
  botEnabledInput.checked = !!bot.enabled;
  const apiCheck = document.getElementById("botApiEnabled");
  if(apiCheck) apiCheck.checked = !!bot.apiEnabled;
  renderBotApiBox(bot);
  botSourceDirty = false;
  if(saveBotBtn) saveBotBtn.textContent = "Сохранить";
  if(restartBotBtn) restartBotBtn.disabled = false;
  if(deleteBotBtn) deleteBotBtn.disabled = false;
  botErrorEl.textContent = "";
  botSuccessEl.textContent = "";
  renderBotsList();
  updateBotLangNote();
}

async function openBotsModal(botId){
  if(!botsModal) return;
  botErrorEl.textContent = "";
  botSuccessEl.textContent = "";
  botsModal.classList.remove("hidden");
  await Promise.all([loadBotLanguages(), loadMyBots()]);
  if(botId){
    selectBot(botId);
  }else if(myBots.length){
    selectBot(myBots[0].id);
  }else{
    startNewBot();
  }
}

document.getElementById("botsBtn").onclick = () => openBotsModal();
document.getElementById("closeBotsBtn").onclick = () => botsModal.classList.add("hidden");
botsModal.addEventListener("click", e => { if(e.target === botsModal) botsModal.classList.add("hidden"); });
document.getElementById("newBotBtn").onclick = startNewBot;

botSourceInput.addEventListener("input", () => { botSourceDirty = true; });
botLanguageSelect.addEventListener("change", () => {
  const lang = botLanguages.find(l => l.id === botLanguageSelect.value);
  if(lang && lang.available && !botSourceDirty) botSourceInput.value = lang.example;
  updateBotLangNote();
});
botSourceInput.addEventListener("keydown", e => {
  if(e.key === "Tab"){
    e.preventDefault();
    const start = botSourceInput.selectionStart;
    const end = botSourceInput.selectionEnd;
    botSourceInput.value =
      botSourceInput.value.slice(0, start) + "  " + botSourceInput.value.slice(end);
    botSourceInput.selectionStart = botSourceInput.selectionEnd = start + 2;
    botSourceDirty = true;
  }
});

botForm.addEventListener("submit", async e => {
  e.preventDefault();
  botErrorEl.textContent = "";
  botSuccessEl.textContent = "";

  const payload = {
    name: botNameInput.value.trim(),
    description: botDescriptionInput.value.trim(),
    language: botLanguageSelect.value,
    source: botSourceInput.value,
    enabled: botEnabledInput.checked,
    apiEnabled: !!(document.getElementById("botApiEnabled") && document.getElementById("botApiEnabled").checked),
  };

  if(!payload.name){
    botErrorEl.textContent = "Введите имя бота";
    return;
  }
  if(!payload.language){
    botErrorEl.textContent = "Выберите язык программирования";
    return;
  }

  const wasNew = !editingBotId;
  saveBotBtn.disabled = true;
  saveBotBtn.textContent = "Сохранение...";

  try{
    const bot = editingBotId
      ? await apiFetch("/api/bots/" + editingBotId, { method: "PUT", body: JSON.stringify(payload) })
      : await apiFetch("/api/bots", { method: "POST", body: JSON.stringify(payload) });

    editingBotId = bot.id;
    await loadMyBots();
    selectBot(bot.id);

    await loadConversations();
    if(!searchMode) renderChatList();

    if(activeChat && activeChat.isBot && activeChat.id === bot.id){
      activeChat.botLanguage = bot.language;
      activeChat.displayName = bot.name;
      updateBotHeader();
      const nameEl = document.querySelector(".chat-header .name");
      if(nameEl) nameEl.textContent = bot.name;
    }

    if(wasNew){
      const conv = conversations.find(c => c.type === "user" && c.id === bot.id);
      if(conv){
        botsModal.classList.add("hidden");
        openChat(conv);
      }
    }else{
      botSuccessEl.textContent = "Сохранено. Следующее сообщение запустит бота с новым кодом.";
    }
  }catch(err){
    botErrorEl.textContent = err.message;
  }finally{
    saveBotBtn.disabled = false;
    saveBotBtn.textContent = editingBotId ? "Сохранить" : "Создать";
  }
});

restartBotBtn.onclick = async () => {
  if(!editingBotId) return;
  botErrorEl.textContent = "";
  botSuccessEl.textContent = "";
  try{
    await apiFetch("/api/bots/" + editingBotId + "/restart", { method: "POST" });
    botSuccessEl.textContent = "Процесс остановлен. Следующее сообщение запустит бота заново.";
  }catch(e){
    botErrorEl.textContent = e.message;
  }
};

if(reissueBotTokenBtn){
  reissueBotTokenBtn.onclick = async () => {
    if(!editingBotId) return;
    if(!confirm("Выпустить новый токен? Старый перестанет работать.")) return;
    botErrorEl.textContent = "";
    botSuccessEl.textContent = "";
    try{
      const data = await apiFetch("/api/bots/" + editingBotId + "/token", { method: "POST" });
      const bot = myBots.find(b => b.id === editingBotId);
      if(bot) bot.token = data.token;
      const tokenEl = document.getElementById("botApiToken");
      if(tokenEl) tokenEl.textContent = data.token;
      botSuccessEl.textContent = "Токен обновлён.";
    }catch(e){
      botErrorEl.textContent = e.message;
    }
  };
}

window.onBotApiToggle = function(checked){
  const box = document.getElementById("botApiBox");
  if(!box) return;
  if(checked){
    const current = myBots.find(b => b.id === editingBotId);
    box.classList.remove("hidden");
    renderBotApiBox(Object.assign({}, current || {}, { apiEnabled: true, token: (current && current.token) || "" }));
  }else{
    box.classList.add("hidden");
  }
};

deleteBotBtn.onclick = async () => {
  if(!editingBotId) return;
  const bot = myBots.find(b => b.id === editingBotId);
  const name = bot ? bot.name : "бота";
  if(!confirm("Удалить бота «" + name + "»? Вся переписка с ним будет удалена.")) return;

  const removedId = editingBotId;
  botErrorEl.textContent = "";
  botSuccessEl.textContent = "";
  try{
    await apiFetch("/api/bots/" + removedId, { method: "DELETE" });
  }catch(e){
    botErrorEl.textContent = e.message;
    return;
  }

  editingBotId = null;
  await loadMyBots();
  startNewBot();

  if(activeChat && activeChat.isBot && activeChat.id === removedId){
    activeChat = null;
    activeChatKey = null;
    messagesCache = {};
    chatWindowEl.innerHTML = `
      <div class="empty-state">
        <div class="icon">${icon("terminal")}</div>
        <div>Бот удалён. Выберите другой чат или создайте нового бота.</div>
      </div>`;
  }

  await loadConversations();
  if(!searchMode) renderChatList();
};

document.getElementById("avatarFileInput").addEventListener("change", async e => {
  const file = e.target.files[0];
  if(!file) return;
  try{
    const formData = new FormData();
    formData.append("avatar", file);
    const result = await apiUpload("/api/upload/avatar", formData);
    currentUser.avatarUrl = result.avatarUrl;
    setAvatarBg(document.getElementById("avatarPreview"), currentUser);
    setAvatarBg(document.getElementById("myAvatar"), currentUser);
    if(activeChatKey) renderMessages(activeChatKey);
    loadConversations();
  }catch(err){
    alert("Не удалось загрузить аватарку: " + err.message);
  }
});

/* Сохранение имени, логина и email */
document.getElementById("profileForm").addEventListener("submit", async e => {
  e.preventDefault();
  const btn = e.target.querySelector('button[type="submit"]');
  const errEl = document.getElementById("profileError");
  const successEl = document.getElementById("profileSuccess");
  errEl.textContent = "";
  successEl.textContent = "";

  const displayName = document.getElementById("profileDisplayName").value.trim();
  const username = document.getElementById("profileUsername").value.trim();
  const email = document.getElementById("profileEmail").value.trim();

  btn.disabled = true;
  const oldLabel = btn.textContent;
  btn.textContent = "Сохранение...";
  try{
    const data = await apiFetch("/api/account", {
      method: "PUT",
      body: JSON.stringify({ displayName, username, email }),
    });
    currentUser = Object.assign({}, currentUser, data.user);
    document.getElementById("myName").textContent = currentUser.displayName;
    setAvatarBg(document.getElementById("myAvatar"), currentUser);
    setAvatarBg(document.getElementById("avatarPreview"), currentUser);
    successEl.textContent = "Изменения сохранены";
    loadConversations();
  }catch(err){
    errEl.textContent = err.message;
  }finally{
    btn.disabled = false;
    btn.textContent = oldLabel;
  }
});

document.getElementById("changePasswordForm").addEventListener("submit", async e => {
  e.preventDefault();
  const currentPassword = document.getElementById("currentPasswordInput").value;
  const newPassword = document.getElementById("newPasswordInput").value;
  const errEl = document.getElementById("changePasswordError");
  const successEl = document.getElementById("changePasswordSuccess");
  errEl.textContent = "";
  successEl.textContent = "";

  try{
    await apiFetch("/api/change-password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) });
    successEl.textContent = "Пароль успешно изменён!";
    document.getElementById("changePasswordForm").reset();
  }catch(err){
    errEl.textContent = err.message;
  }
});

/* Удаление своего аккаунта */
document.getElementById("deleteAccountForm").addEventListener("submit", async e => {
  e.preventDefault();
  const errEl = document.getElementById("deleteAccountError");
  errEl.textContent = "";

  if(localStorage.getItem("adminToken")){
    errEl.textContent = "Недоступно в режиме администратора.";
    return;
  }

  const password = document.getElementById("deleteAccountPassword").value;
  if(!confirm("Удалить аккаунт навсегда? Это действие необратимо.")) return;
  if(!confirm("Точно удалить? Переписка и созданные группы тоже будут удалены.")) return;

  const btn = document.getElementById("deleteAccountBtn");
  btn.disabled = true;
  btn.textContent = "Удаление...";
  try{
    await apiFetch("/api/account", { method: "DELETE", body: JSON.stringify({ password }) });
    localStorage.removeItem("token");
    localStorage.removeItem("adminToken");
    localStorage.removeItem("adminName");
    document.body.classList.remove("impersonating");
    if(socket) socket.disconnect();
    location.reload();
  }catch(err){
    errEl.textContent = err.message;
    btn.disabled = false;
    btn.textContent = "Удалить аккаунт навсегда";
  }
});

/* ===================== АКТИВНЫЕ СЕАНСЫ ===================== */
let sessionsCache = [];

function fmtLastSeen(ts){
  if(!ts) return "неизвестно";
  const diff = Date.now() - ts;
  if(diff < 60 * 1000) return "только что";
  if(diff < 60 * 60 * 1000) return Math.floor(diff / 60000) + " мин назад";
  if(diff < 24 * 60 * 60 * 1000) return Math.floor(diff / 3600000) + " ч назад";
  const d = new Date(ts);
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" }) + ", " + fmtTime(ts);
}

function sessionDeviceLabel(s){
  const parts = [s.browser, s.os].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Неизвестное устройство";
}

async function loadSessions(){
  const list = document.getElementById("sessionsList");
  if(!list) return;
  const errEl = document.getElementById("sessionsError");
  const okEl = document.getElementById("sessionsSuccess");
  if(errEl) errEl.textContent = "";
  if(okEl) okEl.textContent = "";
  list.innerHTML = `<div class="sessions-empty">Загрузка...</div>`;

  try{
    sessionsCache = await apiFetch("/api/sessions");
    renderSessions();
  }catch(err){
    list.innerHTML = `<div class="sessions-empty">Не удалось загрузить список устройств</div>`;
    if(errEl) errEl.textContent = err.message;
  }
}

function renderSessions(){
  const list = document.getElementById("sessionsList");
  const btn = document.getElementById("revokeOtherSessionsBtn");
  if(!list || !btn) return;

  const others = sessionsCache.filter(s => !s.current);
  btn.disabled = others.length === 0;
  btn.textContent = others.length
    ? `Завершить все другие сеансы (${others.length})`
    : "Других активных сеансов нет";

  if(sessionsCache.length === 0){
    list.innerHTML = `<div class="sessions-empty">Нет активных сеансов</div>`;
    return;
  }

  list.innerHTML = "";
  sessionsCache.forEach(s => {
    const row = document.createElement("div");
    row.className = "session-row" + (s.current ? " current" : "");

    const deviceIcon = document.createElement("div");
    deviceIcon.className = "session-icon";
    deviceIcon.innerHTML = icon(s.deviceType === "mobile" ? "smartphone" : s.deviceType === "tablet" ? "tablet" : "monitor");

    const info = document.createElement("div");
    info.className = "session-info";

    const title = document.createElement("div");
    title.className = "session-title";
    const nameEl = document.createElement("span");
    nameEl.textContent = sessionDeviceLabel(s);
    title.appendChild(nameEl);

    if(s.current){
      const badge = document.createElement("span");
      badge.className = "session-current-badge";
      badge.textContent = "это устройство";
      title.appendChild(badge);
    }

    const meta = document.createElement("div");
    meta.className = "session-meta";
    meta.textContent = (s.ip ? `IP: ${s.ip} · ` : "") + `активность: ${fmtLastSeen(s.lastSeenAt)}`;

    info.append(title, meta);
    row.append(deviceIcon, info);

    if(!s.current){
      const kill = document.createElement("button");
      kill.type = "button";
      kill.className = "session-kill-btn";
      kill.textContent = "Завершить";
      kill.onclick = () => revokeSession(s);
      row.appendChild(kill);
    }

    list.appendChild(row);
  });
}

async function revokeSession(s){
  if(s.current) return;
  if(!confirm(`Завершить сеанс «${sessionDeviceLabel(s)}»?`)) return;

  const errEl = document.getElementById("sessionsError");
  const okEl = document.getElementById("sessionsSuccess");
  if(errEl) errEl.textContent = "";
  if(okEl) okEl.textContent = "";

  try{
    await apiFetch("/api/sessions/" + encodeURIComponent(s.id), { method: "DELETE" });
    await loadSessions();
    const ok = document.getElementById("sessionsSuccess");
    if(ok) ok.textContent = "Сеанс завершён";
  }catch(err){
    if(errEl) errEl.textContent = err.message;
  }
}

document.getElementById("revokeOtherSessionsBtn").onclick = async () => {
  const others = sessionsCache.filter(s => !s.current);
  if(others.length === 0) return;
  if(!confirm(`Завершить все другие сеансы (${others.length})? На этих устройствах потребуется войти заново.`)) return;

  const errEl = document.getElementById("sessionsError");
  const okEl = document.getElementById("sessionsSuccess");
  if(errEl) errEl.textContent = "";
  if(okEl) okEl.textContent = "";

  try{
    const data = await apiFetch("/api/sessions/revoke-others", { method: "POST" });
    await loadSessions();
    const ok = document.getElementById("sessionsSuccess");
    if(ok) ok.textContent = `Завершено сеансов: ${data.revoked}`;
  }catch(err){
    if(errEl) errEl.textContent = err.message;
  }
};

/* ===================== ADMIN PANEL ===================== */
const adminModal = document.getElementById("adminModal");
let adminUsersCache = [];

document.getElementById("adminBtn").onclick = () => openAdminPanel();
document.getElementById("closeAdminBtn").onclick = () => adminModal.classList.add("hidden");
adminModal.addEventListener("click", e => { if(e.target === adminModal) adminModal.classList.add("hidden"); });
document.getElementById("adminSearch").addEventListener("input", renderAdminUsers);

document.getElementById("returnToAdminBtn").onclick = returnToAdmin;

async function openAdminPanel(){
  document.getElementById("adminSearch").value = "";
  const list = document.getElementById("adminUserList");
  list.innerHTML = `<div class="picker-empty">Загрузка...</div>`;
  adminModal.classList.remove("hidden");
  try{
    adminUsersCache = await apiFetch("/api/admin/users");
    renderAdminUsers();
  }catch(err){
    list.innerHTML = `<div class="picker-empty">${escapeHtml(err.message)}</div>`;
  }
}

function renderAdminUsers(){
  const list = document.getElementById("adminUserList");
  const q = document.getElementById("adminSearch").value.trim().toLowerCase();
  const users = adminUsersCache.filter(u =>
    !q ||
    (u.displayName || "").toLowerCase().includes(q) ||
    (u.username || "").toLowerCase().includes(q)
  );

  if(users.length === 0){
    list.innerHTML = `<div class="picker-empty">Пользователи не найдены</div>`;
    return;
  }

  list.innerHTML = "";
  users.forEach(u => {
    const row = document.createElement("div");
    row.className = "admin-user-row clickable";
    row.title = "Посмотреть аккаунт";
    row.onclick = () => openAdminUser(u.id);

    const av = document.createElement("div");
    av.className = "avatar";
    setAvatarBg(av, u);

    const info = document.createElement("div");
    info.className = "admin-user-info";
    const badges = [];
    if(u.isAdmin) badges.push('<span class="admin-badge">админ</span>');
    if(u.id === currentUser.id) badges.push('<span class="admin-badge">вы</span>');
    info.innerHTML = `
      <div class="admin-user-name">${escapeHtml(u.displayName)}${badges.join("")}</div>
      <div class="admin-user-login">@${escapeHtml(u.username)} · id ${u.id}</div>
    `;

    const meta = document.createElement("div");
    meta.className = "admin-user-meta";
    meta.innerHTML = `${u.messagesCount} сообщ.<br>${u.groupsCount} групп`;

    const btn = document.createElement("button");
    btn.className = "admin-login-btn";
    btn.onclick = e => { e.stopPropagation(); };
    if(u.id === currentUser.id){
      btn.disabled = true;
      btn.textContent = "Это вы";
    } else {
      btn.textContent = "Войти";
      btn.onclick = e => { e.stopPropagation(); impersonateUser(u); };
    }

    row.append(av, info, meta, btn);
    list.appendChild(row);
  });
}

async function impersonateUser(u){
  if(!confirm(`Войти в аккаунт «${u.displayName}» (@${u.username})?`)) return;
  try{
    const data = await apiFetch(`/api/admin/impersonate/${u.id}`, { method: "POST" });

    // Сохраняем исходную админскую сессию, чтобы можно было вернуться
    if(!localStorage.getItem("adminToken")){
      localStorage.setItem("adminToken", getToken());
      localStorage.setItem("adminName", currentUser.displayName || currentUser.username);
    }
    localStorage.setItem("token", data.token);
    if(socket) socket.disconnect();
    location.reload();
  }catch(err){
    alert("Не удалось войти в аккаунт: " + err.message);
  }
}

function returnToAdmin(){
  const adminToken = localStorage.getItem("adminToken");
  if(!adminToken) return;
  localStorage.setItem("token", adminToken);
  localStorage.removeItem("adminToken");
  localStorage.removeItem("adminName");
  document.body.classList.remove("impersonating");
  if(socket) socket.disconnect();
  location.reload();
}

/* ---------- Просмотр аккаунта пользователя (админ) ---------- */
const adminUserModal = document.getElementById("adminUserModal");

function closeAdminUserView(){
  adminUserModal.classList.add("hidden");
  adminModal.classList.remove("hidden");
}

document.getElementById("closeAdminUserBtn").onclick = closeAdminUserView;
adminUserModal.addEventListener("click", e => {
  if(e.target === adminUserModal) closeAdminUserView();
});

function fmtDateTime(ts){
  if(!ts) return "—";
  const d = new Date(ts);
  return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" }) + " " + fmtTime(ts);
}

async function openAdminUser(id){
  const body = document.getElementById("adminUserBody");
  body.innerHTML = `<div class="picker-empty">Загрузка...</div>`;
  adminModal.classList.add("hidden");
  adminUserModal.classList.remove("hidden");
  try{
    const data = await apiFetch("/api/admin/users/" + encodeURIComponent(id));
    renderAdminUser(data);
  }catch(err){
    body.innerHTML = `<div class="picker-empty">${escapeHtml(err.message)}</div>`;
  }
}

function renderAdminUser(data){
  const body = document.getElementById("adminUserBody");
  const u = data.user;
  body.innerHTML = "";

  /* Шапка профиля */
  const head = document.createElement("div");
  head.className = "account-head";

  const av = document.createElement("div");
  av.className = "account-avatar";
  setAvatarBg(av, u);

  const headInfo = document.createElement("div");
  headInfo.className = "account-head-info";

  const nameEl = document.createElement("div");
  nameEl.className = "account-name";
  nameEl.textContent = u.displayName;
  if(u.isAdmin){
    const b = document.createElement("span");
    b.className = "admin-badge";
    b.textContent = "админ";
    nameEl.appendChild(b);
  }
  if(u.id === currentUser.id){
    const b = document.createElement("span");
    b.className = "admin-badge";
    b.textContent = "вы";
    nameEl.appendChild(b);
  }

  const loginEl = document.createElement("div");
  loginEl.className = "account-login";
  loginEl.textContent = `@${u.username} · id ${u.id}`;

  headInfo.append(nameEl, loginEl);
  head.append(av, headInfo);

  /* Факты */
  const facts = document.createElement("div");
  facts.className = "account-facts";
  const addFact = (label, value) => {
    const item = document.createElement("div");
    item.className = "account-fact";
    const l = document.createElement("span");
    l.textContent = label;
    const v = document.createElement("b");
    v.textContent = value;
    item.append(l, v);
    facts.appendChild(item);
  };
  addFact("Email", u.email || "не указан");
  addFact("Регистрация", fmtDateTime(u.createdAt));
  addFact("Сообщений", String(data.stats.messagesCount));
  addFact("Групп", String(data.stats.groupsCount));

  body.append(head, facts);

  /* Устройства */
  const sTitle = document.createElement("h3");
  sTitle.className = "account-section-title";
  sTitle.textContent = `Активные устройства (${data.sessions.length})`;
  body.appendChild(sTitle);

  if(data.sessions.length === 0){
    const empty = document.createElement("div");
    empty.className = "sessions-empty";
    empty.textContent = "Нет активных сеансов";
    body.appendChild(empty);
  } else {
    const list = document.createElement("div");
    list.className = "sessions-list";
    data.sessions.forEach(s => {
      const row = document.createElement("div");
      row.className = "session-row";

      const deviceIcon = document.createElement("div");
      deviceIcon.className = "session-icon";
      deviceIcon.innerHTML = icon(s.deviceType === "mobile" ? "smartphone" : s.deviceType === "tablet" ? "tablet" : "monitor");

      const info = document.createElement("div");
      info.className = "session-info";
      const title = document.createElement("div");
      title.className = "session-title";
      title.textContent = sessionDeviceLabel(s);
      const meta = document.createElement("div");
      meta.className = "session-meta";
      meta.textContent = (s.ip ? `IP: ${s.ip} · ` : "") + `активность: ${fmtLastSeen(s.lastSeenAt)}`;

      info.append(title, meta);
      row.append(deviceIcon, info);
      list.appendChild(row);
    });
    body.appendChild(list);
  }

  /* Чаты */
  const cTitle = document.createElement("h3");
  cTitle.className = "account-section-title";
  cTitle.textContent = `Чаты (${data.chats.length})`;
  body.appendChild(cTitle);

  if(data.chats.length === 0){
    const empty = document.createElement("div");
    empty.className = "sessions-empty";
    empty.textContent = "Переписок нет";
    body.appendChild(empty);
  } else {
    const list = document.createElement("div");
    list.className = "account-chats";
    data.chats.forEach(c => {
      const row = document.createElement("div");
      row.className = "account-chat-row";

      const chatIcon = document.createElement("div");
      chatIcon.className = "account-chat-icon";
      if(c.type === "group"){
        chatIcon.innerHTML = icon("users");
      } else {
        setAvatarBg(chatIcon, { displayName: c.name, color: c.color, avatarUrl: c.avatarUrl });
      }

      const info = document.createElement("div");
      info.className = "account-chat-info";
      const name = document.createElement("div");
      name.className = "account-chat-name";
      name.innerHTML = c.type === "group"
        ? `<span class="chat-kind">${icon("users")}</span>${escapeHtml(c.name)}`
        : escapeHtml(c.name);
      const preview = document.createElement("div");
      preview.className = "account-chat-preview";
      preview.textContent = c.lastText || "Нет сообщений";
      info.append(name, preview);

      const time = document.createElement("div");
      time.className = "account-chat-time";
      time.textContent = c.lastTime ? fmtLastSeen(c.lastTime) : "";

      row.append(chatIcon, info, time);
      list.appendChild(row);
    });
    body.appendChild(list);
  }

  /* Кнопка входа */
  const loginBtn = document.createElement("button");
  loginBtn.className = "auth-btn";
  loginBtn.style.marginTop = "16px";
  if(u.id === currentUser.id){
    loginBtn.disabled = true;
    loginBtn.textContent = "Это ваш аккаунт";
  } else {
    loginBtn.textContent = "Войти в аккаунт";
    loginBtn.onclick = () => impersonateUser(u);
  }
  body.appendChild(loginBtn);

  /* Опасная зона: удаление аккаунта администратором */
  if(u.id !== currentUser.id){
    const danger = document.createElement("div");
    danger.className = "account-danger";

    const dTitle = document.createElement("h3");
    dTitle.className = "account-section-title danger-title";
    dTitle.textContent = "Опасная зона";

    const dHint = document.createElement("p");
    dHint.className = "hint";
    dHint.textContent = "Аккаунт, переписка, созданные группы и загруженные файлы будут удалены безвозвратно.";

    const delBtn = document.createElement("button");
    delBtn.className = "danger-btn";
    delBtn.textContent = "Удалить аккаунт";
    delBtn.onclick = () => deleteUserAsAdmin(u);

    danger.append(dTitle, dHint, delBtn);
    body.appendChild(danger);
  }
}

async function deleteUserAsAdmin(u){
  if(!u || u.id === currentUser.id) return;
  if(!confirm(`Удалить аккаунт «${u.displayName}» (@${u.username})?`)) return;
  if(!confirm("Все сообщения, группы и файлы этого пользователя будут удалены безвозвратно. Продолжить?")) return;

  try{
    await apiFetch(`/api/admin/users/${encodeURIComponent(u.id)}`, { method: "DELETE" });
    adminUserModal.classList.add("hidden");
    await openAdminPanel();
  }catch(err){
    alert("Не удалось удалить аккаунт: " + err.message);
  }
}

/* ===================== WEBRTC AUDIO/VIDEO CALLS ===================== */
const callOverlay = document.getElementById("callOverlay");
const callAvatarEl = document.getElementById("callAvatar");
const callNameEl = document.getElementById("callName");
const callStatusEl = document.getElementById("callStatus");
const callVideoWrap = document.getElementById("callVideoWrap");
const remoteVideoEl = document.getElementById("remoteVideo");
const localVideoEl = document.getElementById("localVideo");
const callActionsIncoming = document.getElementById("callActionsIncoming");
const callActionsActive = document.getElementById("callActionsActive");

let pendingIncomingOffer = null;
let currentCallType = "audio";

function genCallId(){
  return "call_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
}

async function startCall(type){
  if(!activeChat || isGroupChat() || currentCallId) return;

  currentCallType = type;
  currentCallId = genCallId();
  currentCallPeerId = activeChat.id;
  isCaller = true;
  pendingIceCandidates = [];
  remoteDescriptionSet = false;
  connectedSoundPlayed = false;
  iceSendEnabled = false;
  outgoingIceQueue = [];

  showCallUI(activeChat, type, "Вызов...");

  try{
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: type === "video" });
    if(type === "video"){
      localVideoEl.srcObject = localStream;
      callVideoWrap.classList.remove("hidden");
    }

    peerConnection = createPeerConnection();
    localStream.getTracks().forEach(track => peerConnection.addTrack(track, localStream));

    const offer = await peerConnection.createOffer();
    await peerConnection.setLocalDescription(offer);

    socket.emit("call_invite", { to: currentCallPeerId, callType: type, callId: currentCallId, offer });
    iceSendEnabled = true;
    outgoingIceQueue.forEach(candidate => {
      socket.emit("call_ice_candidate", { callId: currentCallId, candidate });
    });
    outgoingIceQueue = [];
    startRingtone("outgoing");
  }catch(err){
    finishCallNotice("Нет доступа к камере/микрофону", { sound: "failed" });
  }
}

function flushPendingIce(){
  if(!peerConnection || !remoteDescriptionSet) return;
  const queue = pendingIceCandidates;
  pendingIceCandidates = [];
  queue.forEach(candidate => {
    peerConnection.addIceCandidate(new RTCIceCandidate(candidate)).catch(()=>{});
  });
}

function createPeerConnection(){
  const pc = new RTCPeerConnection(ICE_SERVERS);

  pc.onicecandidate = (event) => {
    if(!event.candidate || !currentCallPeerId) return;
    // Не отправляем ICE раньше call_invite: сервер ещё не знает о звонке
    if(isCaller && !iceSendEnabled){
      outgoingIceQueue.push(event.candidate);
      return;
    }
    socket.emit("call_ice_candidate", { callId: currentCallId, candidate: event.candidate });
  };

  pc.ontrack = (event) => {
    const stream = event.streams[0];
    remoteVideoEl.srcObject = stream;
    const hasVideo = !!(stream && stream.getVideoTracks().length);
    if(currentCallType === "video" && hasVideo){
      callVideoWrap.classList.remove("hidden");
    }
  };

  pc.onconnectionstatechange = () => {
    if(pc !== peerConnection) return;
    if(pc.connectionState === "connected"){
      stopRingtone();
      callStatusEl.textContent = "На связи";
      if(!connectedSoundPlayed){
        connectedSoundPlayed = true;
        playCallConnectedSound();
      }
    }else if(pc.connectionState === "failed"){
      finishCallNotice("Не удалось соединиться", { sound: "failed" });
    }
  };

  return pc;
}

function handleIncomingCall({ callId, from, fromName, fromColor, fromAvatar, callType, offer }){
  // Уже в звонке — отклоняем новый, не ломая текущий
  if(currentCallId){
    socket.emit("call_reject", { callId, to: from });
    return;
  }

  currentCallId = callId;
  currentCallPeerId = from;
  isCaller = false;
  pendingIncomingOffer = offer;
  pendingIceCandidates = [];
  remoteDescriptionSet = false;
  connectedSoundPlayed = false;
  iceSendEnabled = false;
  outgoingIceQueue = [];

  const conv = conversations.find(c => c.type === "user" && c.id === from) || {
    displayName: fromName || "Неизвестный",
    color: fromColor || "#888",
    avatarUrl: fromAvatar || null,
  };

  showCallUI(conv, callType, callType === "video" ? "Входящий видеозвонок" : "Входящий звонок");
  startRingtone("incoming");

  if(document.hidden){
    callNotification = showDesktopNotification({
      title: callType === "video" ? "Входящий видеозвонок" : "Входящий звонок",
      body: (conv.displayName || "Неизвестный") + " звонит вам",
      icon: conv.avatarUrl || "/icon.svg",
      tag: "call:" + callId,
    });
  }
}

document.getElementById("acceptCallBtn").onclick = async () => {
  stopRingtone();
  clearCallNotification();

  const isVideo = callStatusEl.dataset.type === "video";
  if(!pendingIncomingOffer) return;

  try{
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: isVideo });
    if(isVideo){
      localVideoEl.srcObject = localStream;
      callVideoWrap.classList.remove("hidden");
    }

    peerConnection = createPeerConnection();
    localStream.getTracks().forEach(track => peerConnection.addTrack(track, localStream));

    await peerConnection.setRemoteDescription(new RTCSessionDescription(pendingIncomingOffer));
    remoteDescriptionSet = true;
    flushPendingIce();

    const answer = await peerConnection.createAnswer();
    await peerConnection.setLocalDescription(answer);

    socket.emit("call_answer", { callId: currentCallId, answer });

    callActionsIncoming.classList.add("hidden");
    callActionsActive.classList.remove("hidden");
    callStatusEl.textContent = "Соединение...";
  }catch(err){
    if(currentCallId) socket.emit("call_reject", { callId: currentCallId });
    finishCallNotice("Не удалось принять звонок", { sound: "failed" });
  }
};

document.getElementById("rejectCallBtn").onclick = rejectCall;
document.getElementById("endCallBtn").onclick = endCall;

function rejectCall(){
  stopRingtone();
  clearCallNotification();
  if(currentCallId){
    socket.emit("call_reject", { callId: currentCallId });
  }
  playCallEndedSound();
  closeCallUI();
}

function endCall(){
  stopRingtone();
  clearCallNotification();
  if(currentCallId){
    socket.emit("call_end", { callId: currentCallId });
  }
  playCallEndedSound();
  closeCallUI();
}

async function handleCallAnswered({ callId, answer }){
  if(callId !== currentCallId || !peerConnection) return;
  stopRingtone();
  try{
    await peerConnection.setRemoteDescription(new RTCSessionDescription(answer));
    remoteDescriptionSet = true;
    flushPendingIce();
  }catch(e){}
  callActionsIncoming.classList.add("hidden");
  callActionsActive.classList.remove("hidden");
  callStatusEl.textContent = "Соединение...";
}

function handleRemoteIceCandidate({ callId, candidate }){
  if(callId !== currentCallId) return;
  // Кандидаты могут прийти раньше, чем будет установлено remote description
  if(!peerConnection || !remoteDescriptionSet){
    pendingIceCandidates.push(candidate);
    return;
  }
  peerConnection.addIceCandidate(new RTCIceCandidate(candidate)).catch(()=>{});
}

function finishCallNotice(text, { sound = "ended" } = {}){
  stopRingtone();
  if(sound === "failed") playCallFailedSound();
  else if(sound === "ended") playCallEndedSound();

  if(callStatusEl) callStatusEl.textContent = text;
  callActionsIncoming.classList.add("hidden");
  callActionsActive.classList.add("hidden");

  if(callCloseTimer) clearTimeout(callCloseTimer);
  callCloseTimer = setTimeout(() => {
    callCloseTimer = null;
    closeCallUI();
  }, 1700);
}

function handleCallRejected(){
  if(!currentCallId) return;
  finishCallNotice("Звонок отклонён");
}

function handleCallEnded({ callId, reason } = {}){
  if(!currentCallId) return;
  if(callId && callId !== currentCallId) return;

  clearCallNotification();

  if(!isCaller && reason === "cancelled"){
    if(document.hidden){
      showDesktopNotification({
        title: "Пропущенный звонок",
        body: callNameEl.textContent || "",
        icon: "/icon.svg",
        tag: "call:" + (currentCallId || "missed"),
      });
    }
    finishCallNotice("Пропущенный звонок");
    return;
  }

  finishCallNotice(reason === "disconnected" ? "Связь потеряна" : "Звонок завершён");
}

function handleCallCancelled({ callId, reason } = {}){
  if(!currentCallId) return;
  if(callId && callId !== currentCallId) return;
  clearCallNotification();

  if(reason === "answered_elsewhere"){
    finishCallNotice("Звонок принят на другом устройстве");
  }else if(reason === "rejected_elsewhere"){
    finishCallNotice("Звонок отклонён");
  }else{
    if(reason === "timeout" && document.hidden){
      showDesktopNotification({
        title: "Пропущенный звонок",
        body: callNameEl.textContent || "",
        icon: "/icon.svg",
        tag: "call:" + (currentCallId || "missed"),
      });
    }
    finishCallNotice("Пропущенный звонок");
  }
}

function handleCallTimeout(){
  if(!currentCallId) return;
  finishCallNotice("Нет ответа");
}

function handleCallBusy({ reason } = {}){
  if(!currentCallId) return;
  finishCallNotice(reason || "Пользователь занят");
}

function handleCallFailed({ reason } = {}){
  if(!currentCallId) return;
  finishCallNotice(reason ? "Не удалось позвонить: " + reason : "Не удалось позвонить", { sound: "failed" });
}

function clearCallNotification(){
  if(callNotification){
    try{ callNotification.close(); }catch(e){}
    callNotification = null;
  }
}

function showCallUI(user, type, statusText){
  if(callCloseTimer){ clearTimeout(callCloseTimer); callCloseTimer = null; }
  currentCallType = type;
  callStatusEl.dataset.type = type;
  setAvatarBg(callAvatarEl, user);
  callNameEl.textContent = user.displayName || "—";
  callStatusEl.textContent = statusText;
  callVideoWrap.classList.add("hidden");
  callActionsIncoming.classList.add("hidden");
  callActionsActive.classList.add("hidden");

  if(isCaller){
    callActionsActive.classList.remove("hidden");
  } else {
    callActionsIncoming.classList.remove("hidden");
  }

  callOverlay.classList.remove("hidden");
}

function closeCallUI(){
  stopRingtone();
  clearCallNotification();
  if(callCloseTimer){ clearTimeout(callCloseTimer); callCloseTimer = null; }

  if(peerConnection){
    peerConnection.close();
    peerConnection = null;
  }
  if(localStream){
    localStream.getTracks().forEach(t => t.stop());
    localStream = null;
  }
  remoteVideoEl.srcObject = null;
  localVideoEl.srcObject = null;

  currentCallId = null;
  currentCallPeerId = null;
  pendingIncomingOffer = null;
  pendingIceCandidates = [];
  remoteDescriptionSet = false;
  connectedSoundPlayed = false;
  iceSendEnabled = false;
  outgoingIceQueue = [];
  isCaller = false;
  isMuted = false;

  const muteBtn = document.getElementById("muteCallBtn");
  if(muteBtn){
    muteBtn.classList.remove("muted");
    muteBtn.innerHTML = icon("mic");
    muteBtn.title = "Микрофон";
  }

  callOverlay.classList.add("hidden");
}

document.getElementById("muteCallBtn").onclick = () => {
  if(!localStream) return;
  isMuted = !isMuted;
  localStream.getAudioTracks().forEach(track => track.enabled = !isMuted);
  const btn = document.getElementById("muteCallBtn");
  btn.classList.toggle("muted", isMuted);
  btn.innerHTML = icon(isMuted ? "micOff" : "mic");
  btn.title = isMuted ? "Включить микрофон" : "Выключить микрофон";
};

/* ===================== INIT ===================== */
tryAutoLogin();
