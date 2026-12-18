/**
 * PDF 편집기 입장·이용 기록 서버 (Google Apps Script)
 * 2026-11 구글 계정 로그인 추가 — 이 파일을 붙여 넣은 뒤 함수 'authorize'를 한 번 실행해 권한을 승인하고,
 * [배포 관리 → 연필 → 버전: 새 버전 → 배포]로 다시 배포한다 ('새 배포'는 주소가 바뀌므로 쓰지 않는다).
 *
 * 구글 시트에 붙여서 '웹 앱'으로 배포한다. 설정 방법은 backend/README.md 참고.
 * - 입장: 이름 / 입장 코드 / 관리자에게 한마디 → '입장기록' 시트
 * - 이용: PDF·이미지 저장 완료 → '이용기록' 시트
 * - 관리자: 이 스크립트를 배포한 구글 계정의 메일로 인증 코드를 받아 인증 → 이용 현황 조회, 입장 코드 변경, 공지사항 등록
 * - 공지사항: '공지사항' 시트. 편집기 오른쪽 아래 공지 버튼에서 누구나 볼 수 있다
 *
 * 입장 코드는 이 스크립트의 '스크립트 속성'에 저장되어 웹에 공개되지 않는다.
 * 관리자 메일 주소도 코드에 적지 않는다 (배포한 계정을 자동으로 쓴다).
 * 아래 값은 처음 한 번만 쓰이고, 이후에는 관리자 화면에서 바꾼다.
 */
const INITIAL_ENTRY_CODE = '0000';

/**
 * 구글 계정 로그인 (2026-11 추가)
 * Google Cloud에서 만든 'OAuth 클라이언트 ID'를 넣으면 입장 코드 대신 구글 로그인으로 입장한다.
 * js/config.js의 GOOGLE_CLIENT_ID와 같은 값이어야 한다. 비워 두면 예전 입장 코드 방식 그대로.
 * - 이 스크립트를 배포한 계정(관리자)으로 로그인하면 관리자 화면이 바로 열린다.
 * - 입장 방식(관리자 화면에서 변경): 'list' 허용한 사람만(처음 로그인하면 승인 요청) / 'open' 구글 계정이면 누구나
 */
const GOOGLE_CLIENT_ID = '492685700328-4pfq0rjrvsq5ifrtgth8korer54lhkgg.apps.googleusercontent.com';
const SESSION_DAYS = 30; // 한 번 로그인하면 이 기간 동안 다시 로그인하지 않는다
const USER_SHEET = '사용자';
const USER_HEADER = ['이메일', '이름', '상태', '처음 로그인', '최근 접속', '상태 변경 시각'];
const STATUS = { allowed: '허용', pending: '승인 대기', blocked: '차단' }; // 시트에는 한글로 적는다 (직접 고쳐도 됨)

const OTP_TTL = 600; // 인증 코드 유효 시간(초)
const OTP_TRIES = 5; // 인증 코드 입력 기회
const OTP_COOLDOWN = 60; // 인증 코드 다시 받기 대기(초)
const ADMIN_SESSION = 21600; // 인증 후 관리자 화면 이용 시간(초, 최대 6시간)

const ENTRY_SHEET = '입장기록';
const EVENT_SHEET = '이용기록';
const CODE_SHEET = '코드로그';
const NOTICE_SHEET = '공지사항';
const NOTICE_HEADER = ['등록 시각', '공지 ID', '제목', '내용', '수정 시각'];
const NOTICE_TITLE_MAX = 60;
const NOTICE_BODY_MAX = 3000;
const ENTRY_HEADER = ['입장 시각', '사용자 ID', '이름', '관리자에게 한마디', '코드 버전'];
const EVENT_HEADER = ['저장 시각', '사용자 ID', '이름', '종류'];
const CODE_HEADER = ['변경 시각', '입장 코드', '코드 버전'];
const NAME_MAX = 20;

// ── 배찌 도구모음 버튼 기록 (2026-12-18) ─────────────────
// 공유 페이지의 버튼 → download.html → 이 서버가 클릭을 기록하고 이동할 주소를 돌려준다.
// 주소는 이 목록에 있는 것만 돌려준다 (다른 사이트로 보내는 데 악용되지 않게).
// 기록은 '버튼 클릭' 기준이다. Drive에서 실제로 받았는지까지는 알 수 없다.
const DOWNLOAD_SHEET = '배찌 프로그램 다운로드 기록';
const DOWNLOAD_HEADER = ['다운로드 시각', '이메일', '프로그램', '파일명', 'Drive 파일 ID', '이벤트 키'];
const DOWNLOAD_DEDUP_SEC = 60; // 같은 사람이 같은 버튼을 이 시간 안에 다시 누르면 한 번만 기록
const BB_FILES = {
  pdf: { program: 'PDF 에디터', name: '웹 접속', id: '', url: 'https://bbs-tool.github.io/bbs-PDF-Editor/' },
  cv: { program: 'CV슬라이드 생성기', name: 'CV슬라이드 생성기_2026-12-17.zip', id: '1iepJTNNtBGgbF9hJbaPkqSN1kQDwGfxs' },
  scr: { program: '설문응답 스크리너', name: '설문 주관식 응답 스크리너_v1.5.zip', id: '1HZMAYcQs2lhdspzM4buxlM5L9xgo6w7m' },
  ss: { program: 'BB 화면보호기', name: 'BB 화면보호기_v2.0.0.zip', id: '166nXuPB6718lNW7bYDNx7iLketSiUxC_' },
};
const MESSAGE_MAX = 50;

function doGet() {
  return out({ ok: true, service: 'pdf-editor-tracking' });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return out({ ok: false, error: 'bad-request' });
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return out(handle(req));
  } catch (err) {
    console.error(err); // 자세한 오류는 Apps Script 실행 기록에서만 본다 (응답에는 보내지 않음)
    return out({ ok: false, error: 'server-error' });
  } finally {
    lock.releaseLock();
  }
}

// 구글 로그인을 쓰는 동안에는 예전 입장 코드·관리자 메일 인증 경로를 받지 않는다 (2026-12-18 보안 점검)
// - 로그인 없이 이용기록에 줄을 쓰거나, 관리자 메일을 반복 발송시키는 것을 막는다
const LEGACY_ACTIONS = ['enter', 'check', 'adminRequestCode', 'adminVerify'];

function handle(req) {
  const conf = settings();
  if (GOOGLE_CLIENT_ID && LEGACY_ACTIONS.indexOf(req.action) !== -1) return { ok: false, error: 'google-login-required' };
  switch (req.action) {
    case 'enter': {
      const name = clean(req.name, NAME_MAX);
      const message = clean(req.message, MESSAGE_MAX);
      const clientId = clean(req.clientId, 64);
      if (!name || !message || !clientId) return { ok: false, error: 'missing' };
      if (String(req.code || '').trim() !== conf.code) return { ok: false, error: 'wrong-code' };
      sheet(ENTRY_SHEET, ENTRY_HEADER).appendRow([new Date(), safe(clientId), safe(name), safe(message), conf.version]);
      return { ok: true, codeVersion: conf.version };
    }
    case 'check':
      // 입장 코드가 바뀌었으면 다시 입장해야 한다
      return String(req.codeVersion) === conf.version ? { ok: true } : { ok: false, error: 'code-changed' };
    case 'track': {
      // 쓰는 도중 코드가 바뀌었어도 이미 입장한 사람의 저장은 기록한다 (다음 접속 때 다시 입장)
      const type = req.type === 'image' ? 'image' : 'pdf';
      if (req.session) {
        // 구글 로그인: 이름·메일은 보낸 값이 아니라 서버가 서명한 로그인 정보에서 꺼낸다 (속일 수 없게)
        const u = sessionUser(req.session);
        if (!u) return { ok: false, error: 'signed-out' };
        const access = checkSession(req.session); // 차단·삭제된 계정의 기록은 받지 않는다
        if (!access.ok) return access;
        sheet(EVENT_SHEET, EVENT_HEADER).appendRow([new Date(), safe(u.email), safe(u.name), type]);
        return { ok: true };
      }
      // 구글 로그인을 쓰는 동안에는 로그인 정보 없는 기록을 받지 않는다
      if (GOOGLE_CLIENT_ID) return { ok: false, error: 'signed-out' };
      sheet(EVENT_SHEET, EVENT_HEADER).appendRow([new Date(), safe(clean(req.clientId, 64)), safe(clean(req.name, NAME_MAX)), type]);
      return { ok: true };
    }
    case 'login':
      if (req.purpose === 'download') return downloadLogin(req.credential);
      return login(req.credential, req.purpose === 'admin');
    case 'download':
      return recordDownload(req.file, req.session);
    case 'session':
      return checkSession(req.session);
    case 'notices':
      // 공지사항은 누구나 볼 수 있다 (편집기 오른쪽 아래 공지 버튼)
      return { ok: true, notices: listNotices() };
    case 'adminRequestCode':
      return requestAdminCode();
    case 'adminVerify':
      return verifyAdminCode(req.code);
    case 'admin':
      return admin(req, conf);
    default:
      return { ok: false, error: 'unknown-action' };
  }
}

// ── 관리자 메일 인증 ───────────────────────────────────

function ownerEmail() {
  return Session.getEffectiveUser().getEmail(); // '나'로 실행되는 웹 앱이므로 배포한 계정
}

function requestAdminCode() {
  const cache = CacheService.getScriptCache();
  if (cache.get('otp-cooldown')) return { ok: false, error: 'too-soon' };
  const code = String(Math.floor(100000 + Math.random() * 900000));
  cache.putAll({ otp: code, 'otp-tries': '0' }, OTP_TTL);
  cache.put('otp-cooldown', '1', OTP_COOLDOWN);
  MailApp.sendEmail(ownerEmail(), "[BB's PDF Editor] 관리자 인증 코드",
    `관리자 인증 코드: ${code}\n\n${OTP_TTL / 60}분 동안 유효합니다.\n직접 요청하지 않았다면 이 메일은 무시하세요.`);
  return { ok: true, sentTo: mask(ownerEmail()) };
}

function verifyAdminCode(code) {
  const cache = CacheService.getScriptCache();
  const otp = cache.get('otp');
  if (!otp) return { ok: false, error: 'code-expired' };
  const tries = Number(cache.get('otp-tries') || 0) + 1;
  if (tries > OTP_TRIES) {
    cache.remove('otp');
    return { ok: false, error: 'too-many-tries' };
  }
  cache.put('otp-tries', String(tries), OTP_TTL);
  if (String(code || '').trim() !== otp) return { ok: false, error: 'wrong-code', left: OTP_TRIES - tries };
  cache.remove('otp');
  const token = Utilities.getUuid();
  cache.put(`admin:${token}`, '1', ADMIN_SESSION);
  return { ok: true, token, expiresIn: ADMIN_SESSION };
}

// abcd1234@gmail.com → ab******@gmail.com
function mask(email) {
  const [id, domain] = String(email).split('@');
  return `${id.slice(0, 2)}${'*'.repeat(Math.max(2, id.length - 2))}@${domain}`;
}

// ── 구글 계정 로그인 ───────────────────────────────────

const isOwner = email => !!email && String(email).toLowerCase() === String(ownerEmail()).toLowerCase();

/**
 * 구글 로그인 결과(ID 토큰)를 구글에 확인하고, 입장을 허용하면 로그인 정보(session)를 준다.
 * forAdmin: 관리자 화면에서 로그인한 경우 — 관리자가 아니면 승인 요청을 만들지 않고 거절만 한다.
 */
/** 구글 ID 토큰을 구글에 확인한다. 정상이면 토큰 정보, 아니면 null */
function verifyIdToken(credential) {
  const res = UrlFetchApp.fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(String(credential || ''))}`, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return null;
  const info = JSON.parse(res.getContentText());
  const issuerOk = info.iss === 'accounts.google.com' || info.iss === 'https://accounts.google.com';
  if (info.aud !== GOOGLE_CLIENT_ID || !issuerOk || String(info.email_verified) !== 'true' || Number(info.exp) * 1000 < Date.now()) return null;
  return info;
}

/**
 * 다운로드 기록용 로그인: 누가 눌렀는지만 확인한다.
 * 편집기 사용자 목록에 올리지 않고(승인 요청·메일 없음), 차단한 계정만 거절한다.
 * 이 로그인 정보로는 편집기를 쓸 수 없다 (편집기는 사용자 목록의 허용 여부를 서버가 다시 확인).
 */
function downloadLogin(credential) {
  if (!GOOGLE_CLIENT_ID) return { ok: false, error: 'not-configured' };
  const info = verifyIdToken(credential);
  if (!info) return { ok: false, error: 'bad-credential' };
  const email = String(info.email).toLowerCase();
  const name = clean(info.name || email.split('@')[0], 40);
  if (isBlocked(email)) return { ok: false, error: 'blocked', email };
  return { ok: true, session: makeSession(email, name), expiresIn: SESSION_DAYS * 86400, user: { email, name } };
}

function isBlocked(email) {
  if (isOwner(email)) return false;
  const s = sheet(USER_SHEET, USER_HEADER);
  const row = userRow(s, email);
  return !!row && statusOf(s.getRange(row, 3).getValue()) === 'blocked';
}

/** 버튼 클릭 기록 → 이동할 주소 */
function recordDownload(file, session) {
  const f = Object.prototype.hasOwnProperty.call(BB_FILES, String(file)) ? BB_FILES[String(file)] : null;
  if (!f) return { ok: false, error: 'unknown-file' };
  const u = sessionUser(session);
  if (!u) return { ok: false, error: 'signed-out' };
  if (isBlocked(u.email)) return { ok: false, error: 'blocked' };
  const url = f.url || `https://drive.google.com/file/d/${f.id}/view`;
  const cache = CacheService.getScriptCache();
  const dedupKey = `dl:${Utilities.base64EncodeWebSafe(u.email)}:${file}`;
  if (cache.get(dedupKey)) return { ok: true, url, duplicate: true };
  sheet(DOWNLOAD_SHEET, DOWNLOAD_HEADER).appendRow([new Date(), safe(u.email), f.program, f.name, f.id, Utilities.getUuid()]);
  cache.put(dedupKey, '1', DOWNLOAD_DEDUP_SEC);
  return { ok: true, url };
}

function login(credential, forAdmin) {
  if (!GOOGLE_CLIENT_ID) return { ok: false, error: 'not-configured' };
  const info = verifyIdToken(credential);
  if (!info) return { ok: false, error: 'bad-credential' };
  const email = String(info.email).toLowerCase();
  const name = clean(info.name || email.split('@')[0], 40);
  const admin = isOwner(email);
  if (forAdmin && !admin) return { ok: false, error: 'not-admin', email };
  const access = admitUser(email, name);
  if (!access.ok) return { ok: false, error: access.error, email };
  sheet(ENTRY_SHEET, ENTRY_HEADER).appendRow([new Date(), email, safe(name), '(구글 로그인)', 'google']);
  return { ok: true, session: makeSession(email, name), expiresIn: SESSION_DAYS * 86400, user: { email, name, picture: String(info.picture || '') }, admin };
}

/** 저장해 둔 로그인 정보가 아직 유효하고, 그 계정이 여전히 허용 상태인지 */
function checkSession(session) {
  const u = sessionUser(session);
  if (!u) return { ok: false, error: 'signed-out' };
  if (isOwner(u.email)) return { ok: true, admin: true };
  const s = sheet(USER_SHEET, USER_HEADER);
  const row = userRow(s, u.email);
  if (!row) return { ok: false, error: 'signed-out' }; // 관리자가 목록에서 지웠다 → 다시 로그인(=다시 요청)
  const status = statusOf(s.getRange(row, 3).getValue());
  if (status === 'blocked') return { ok: false, error: 'blocked' };
  if (status === 'pending' && accessMode() === 'list') return { ok: false, error: 'pending' };
  s.getRange(row, 5).setValue(new Date());
  return { ok: true, admin: false };
}

/**
 * 로그인한 계정을 '사용자' 탭에 올리고 입장 가능 여부를 정한다.
 * 허용한 사람만: 처음 온 사람은 '승인 대기'로 올리고 관리자에게 메일로 알린다.
 * 누구나: 처음 온 사람도 바로 '허용'. 차단한 계정은 어느 방식이든 들어올 수 없다.
 */
function admitUser(email, name) {
  const s = sheet(USER_SHEET, USER_HEADER);
  const row = userRow(s, email);
  const now = new Date();
  const mode = accessMode();
  if (!row) {
    const status = isOwner(email) || mode === 'open' ? 'allowed' : 'pending';
    s.appendRow([email, safe(name), STATUS[status], now, now, now]);
    if (status === 'pending') {
      notifyOwner(email, name);
      return { ok: false, error: 'pending' };
    }
    return { ok: true };
  }
  s.getRange(row, 2).setValue(safe(name));
  s.getRange(row, 5).setValue(now);
  let status = statusOf(s.getRange(row, 3).getValue());
  if (isOwner(email) && status !== 'allowed') status = setStatus(s, row, 'allowed'); // 관리자는 항상 들어온다
  if (status === 'blocked') return { ok: false, error: 'blocked' };
  if (status === 'pending') {
    if (mode !== 'open') return { ok: false, error: 'pending' };
    setStatus(s, row, 'allowed');
  }
  return { ok: true };
}

function notifyOwner(email, name) {
  try {
    MailApp.sendEmail(ownerEmail(), `[BB's PDF Editor] 사용 요청: ${name}`,
      `${name} (${email}) 님이 PDF 편집기 사용을 요청했습니다.\n편집기의 [관리자 모드] → 사용자 목록에서 [허용]을 누르면 바로 쓸 수 있습니다.`);
  } catch (err) {
    // 메일 한도를 넘어도 요청 자체는 '사용자' 탭에 남는다
  }
}

function accessMode() {
  return PropertiesService.getScriptProperties().getProperty('ACCESS_MODE') === 'open' ? 'open' : 'list';
}

function statusOf(label) {
  const v = String(label || '').trim();
  for (const k in STATUS) if (STATUS[k] === v || k === v) return k;
  return 'pending'; // 알 수 없는 값은 안전하게 승인 대기로
}

function setStatus(s, row, status) {
  s.getRange(row, 3, 1, 1).setValue(STATUS[status]);
  s.getRange(row, 6).setValue(new Date());
  return status;
}

function userRow(s, email) {
  const last = s.getLastRow();
  if (last < 2) return 0;
  const emails = s.getRange(2, 1, last - 1, 1).getValues();
  const want = String(email).toLowerCase();
  for (let i = 0; i < emails.length; i++) if (String(emails[i][0]).trim().toLowerCase() === want) return i + 2;
  return 0;
}

function listUsers() {
  return rows(USER_SHEET, USER_HEADER).map(r => ({
    email: String(r[0]).trim().toLowerCase(), name: String(r[1]), status: statusOf(r[2]), first: iso(r[3]), last: iso(r[4]), changed: iso(r[5]),
  })).filter(u => u.email);
}

// 로그인 정보: 메일·이름·만료 시각에 서버만 아는 비밀 값으로 서명한다 (위조·변조 불가, 서버에 따로 저장하지 않음)
function sessionSecret() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('SESSION_SECRET');
  if (!secret) {
    secret = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('SESSION_SECRET', secret);
  }
  return secret;
}

function sign(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, sessionSecret()));
}

function makeSession(email, name) {
  const body = Utilities.base64EncodeWebSafe(JSON.stringify({ e: email, n: name, x: Date.now() + SESSION_DAYS * 86400000 }), Utilities.Charset.UTF_8);
  return `${body}.${sign(body)}`;
}

/** 로그인 정보 → { email, name } (위조됐거나 만료됐으면 null) */
function sessionUser(session) {
  const [body, sig] = String(session || '').split('.');
  if (!body || !sig || sign(body) !== sig) return null;
  try {
    const d = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(body)).getDataAsString('UTF-8'));
    return d.x > Date.now() && d.e ? { email: String(d.e), name: String(d.n || '') } : null;
  } catch (err) {
    return null;
  }
}

/** 관리자 요청인지: 예전 메일 인증 토큰, 또는 관리자 계정의 구글 로그인 정보 */
function isAdminRequest(req) {
  if (req.token && CacheService.getScriptCache().get(`admin:${req.token}`)) return true;
  const u = req.session ? sessionUser(req.session) : null;
  return !!u && isOwner(u.email);
}

/** 새 권한(외부 주소 호출·메일)을 승인받기 위해 Apps Script 편집기에서 한 번 실행하는 함수 */
function authorize() {
  UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo', { muteHttpExceptions: true });
  MailApp.getRemainingDailyQuota();
  sessionSecret();
}

function admin(req, conf) {
  if (!isAdminRequest(req)) return { ok: false, error: 'not-authorized' };
  const props = PropertiesService.getScriptProperties();
  switch (req.op) {
    case 'stats':
      return {
        ok: true,
        code: conf.code,
        codeVersion: conf.version,
        entries: rows(ENTRY_SHEET, ENTRY_HEADER).map(r => ({ time: iso(r[0]), clientId: r[1], name: r[2], message: r[3], codeVersion: String(r[4]) })),
        events: rows(EVENT_SHEET, EVENT_HEADER).map(r => ({ time: iso(r[0]), clientId: r[1], name: r[2], type: r[3] })),
        notices: listNotices(),
        users: listUsers(),
        accessMode: accessMode(),
        google: !!GOOGLE_CLIENT_ID,
        owner: ownerEmail(),
      };
    case 'setAccess':
      // 누구나 → 허용한 사람만으로 바꿔도, 그동안 들어온 사람은 이미 '허용'이라 계속 쓸 수 있다
      props.setProperty('ACCESS_MODE', req.mode === 'open' ? 'open' : 'list');
      return { ok: true, accessMode: accessMode() };
    case 'userSet': {
      const email = clean(req.email, 120).toLowerCase();
      if (!email) return { ok: false, error: 'missing' };
      if (isOwner(email)) return { ok: false, error: 'owner' };
      const s = sheet(USER_SHEET, USER_HEADER);
      const row = userRow(s, email);
      if (req.status === 'remove') {
        if (row) s.deleteRow(row);
      } else if (STATUS[req.status]) {
        if (row) setStatus(s, row, req.status);
        else s.appendRow([email, '', STATUS[req.status], '', '', new Date()]); // 로그인 전에 미리 허용해 두기
      } else {
        return { ok: false, error: 'missing' };
      }
      return { ok: true, users: listUsers() };
    }
    case 'noticeSave': {
      // id가 있으면 수정, 없으면 새로 등록
      const title = clean(req.title, NOTICE_TITLE_MAX);
      const body = cleanText(req.body, NOTICE_BODY_MAX);
      if (!title || !body) return { ok: false, error: 'missing' };
      const s = sheet(NOTICE_SHEET, NOTICE_HEADER);
      if (req.id) {
        const row = noticeRow(s, req.id);
        if (!row) return { ok: false, error: 'not-found' };
        s.getRange(row, 3, 1, 3).setValues([[asText(title), asText(body), new Date()]]);
      } else {
        s.appendRow([new Date(), Utilities.getUuid().slice(0, 8), asText(title), asText(body), '']);
      }
      return { ok: true, notices: listNotices() };
    }
    case 'noticeDelete': {
      const s = sheet(NOTICE_SHEET, NOTICE_HEADER);
      const row = noticeRow(s, req.id);
      if (!row) return { ok: false, error: 'not-found' };
      s.deleteRow(row);
      return { ok: true, notices: listNotices() };
    }
    case 'setCode': {
      const code = clean(req.code, 30);
      if (!code) return { ok: false, error: 'missing' };
      const version = String(Number(conf.version) + 1); // 버전이 바뀌면 모든 이용자가 다시 입장한다
      props.setProperties({ ENTRY_CODE: code, CODE_VERSION: version });
      logCode(code, version);
      return { ok: true, code, codeVersion: version };
    }
    case 'logout':
      CacheService.getScriptCache().remove(`admin:${req.token}`);
      return { ok: true };
    default:
      return { ok: false, error: 'unknown-op' };
  }
}

// ── 도우미 ─────────────────────────────────────────────

function settings() {
  const props = PropertiesService.getScriptProperties();
  let all = props.getProperties();
  if (!all.ENTRY_CODE) {
    props.setProperties({ ENTRY_CODE: INITIAL_ENTRY_CODE, CODE_VERSION: '1' });
    logCode(INITIAL_ENTRY_CODE, '1');
    all = props.getProperties();
  }
  return { code: all.ENTRY_CODE, version: all.CODE_VERSION };
}

// 입장 코드가 정해지거나 바뀔 때마다 '코드로그' 탭에 한 줄 남긴다
function logCode(code, version) {
  // 앞의 '는 '0001' 같은 코드가 숫자 1로 바뀌지 않게 글자로 저장하는 표시 (시트에는 보이지 않음)
  sheet(CODE_SHEET, CODE_HEADER).appendRow([new Date(), `'${code}`, version]);
}

function sheet(name, header) {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const s = book.getSheetByName(name) || book.insertSheet(name);
  // 머리글이 없으면(탭을 직접 만들었거나 기본 시트 이름을 바꾼 경우) 맨 위에 끼워 넣는다
  if (s.getLastRow() === 0) {
    s.appendRow(header);
  } else if (String(s.getRange(1, 1).getValue()) !== header[0]) {
    s.insertRowBefore(1);
    s.getRange(1, 1, 1, header.length).setValues([header]);
  }
  if (s.getFrozenRows() !== 1) s.setFrozenRows(1);
  // 이메일 같은 '글자'가 자동으로 링크·날짜로 바뀌지 않게, 사용자 탭 첫 칸은 글자 형식
  if (name === USER_SHEET && s.getRange(1, 1).getNumberFormat() !== '@') s.getRange('A:A').setNumberFormat('@');
  return s;
}

function rows(name, header) {
  const values = sheet(name, header).getDataRange().getValues();
  return values.slice(1).filter(r => r[0] !== '' && r[0] != null);
}

// 공지사항 목록 (최근 등록 순)
function listNotices() {
  return rows(NOTICE_SHEET, NOTICE_HEADER)
    .map(r => ({ time: iso(r[0]), id: String(r[1]), title: String(r[2]), body: String(r[3]), updated: r[4] ? iso(r[4]) : '' }))
    .filter(n => n.id && n.title)
    .reverse();
}

// 공지 ID가 있는 시트 줄 번호 (머리글이 1번 줄). 없으면 0
function noticeRow(s, id) {
  const ids = s.getRange(1, 2, s.getLastRow(), 1).getValues();
  for (let i = 1; i < ids.length; i++) if (String(ids[i][0]) === String(id || '')) return i + 1;
  return 0;
}

// 줄바꿈은 남기는 clean (공지 내용용)
function cleanText(v, max) {
  return String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, max);
}

function clean(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
}

// 시트에서 수식으로 실행되지 않게 (=, +, -, @로 시작하는 글자)
function safe(v) {
  return /^[=+\-@]/.test(v) ? `'${v}` : v;
}

// 앞에 '를 붙여 날짜·숫자·수식으로 바뀌지 않고 글자 그대로 저장 (시트에는 '가 보이지 않음)
function asText(v) {
  return `'${v}`;
}

function iso(v) {
  return v instanceof Date ? v.toISOString() : String(v);
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
