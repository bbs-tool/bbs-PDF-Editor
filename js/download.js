// 배찌 도구모음 버튼 기록 (2026-12-18)
// 공유 페이지의 버튼 → download.html?f=키 → 기록 서버에 '누가 눌렀는지' 기록 → 서버가 알려 준 주소로 이동
// - PDF 에디터에 이미 로그인한 브라우저는 그 로그인 정보를 그대로 쓴다
// - 없으면 다운로드 기록용 구글 로그인 (편집기 사용 승인 요청은 만들지 않는다)
// - 기록 서버에 연결할 수 없으면 직접 링크를 보여 준다 (기록 때문에 다운로드가 막히지 않게)

import { TRACKING_URL, GOOGLE_CLIENT_ID } from './config.js';
import { getSession, loadGoogle, inAppBrowser } from './account.js';

const KEY = 'bb-download.session'; // { session, email, expires }

// 화면 표시용 이름과 서버 장애 시 직접 링크 (이동 주소는 서버가 정한다)
const FILES = {
  pdf: { label: 'PDF 에디터', verb: '열기', direct: './' },
  cv: { label: 'CV슬라이드 생성기', verb: '다운로드', direct: 'https://drive.google.com/file/d/1iepJTNNtBGgbF9hJbaPkqSN1kQDwGfxs/view' },
  scr: { label: '설문응답 스크리너', verb: '다운로드', direct: 'https://drive.google.com/file/d/1HZMAYcQs2lhdspzM4buxlM5L9xgo6w7m/view' },
  ss: { label: 'BB 화면보호기', verb: '다운로드', direct: 'https://drive.google.com/file/d/166nXuPB6718lNW7bYDNx7iLketSiUxC_/view' },
};

const $ = s => document.querySelector(s);
const fileKey = new URLSearchParams(location.search).get('f') || '';
const file = Object.prototype.hasOwnProperty.call(FILES, fileKey) ? FILES[fileKey] : null;

function show(text, error = false) {
  const el = $('#status');
  el.textContent = text;
  el.classList.toggle('error', error);
}

function showFallback() {
  const box = $('#fallback');
  box.replaceChildren('기록 서버에 연결하지 못했습니다. ', Object.assign(document.createElement('a'), {
    href: file.direct, textContent: `여기를 눌러 바로 ${file.verb}`,
  }));
  box.hidden = false;
}

function ownSession() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    return s && s.session && s.expires > Date.now() ? s : null;
  } catch {
    return null;
  }
}
const saveOwn = s => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 다음에 다시 로그인 */ } };
const clearOwn = () => { try { localStorage.removeItem(KEY); } catch { /* 무시 */ } };

async function callServer(body) {
  // Content-Type을 지정하지 않아야(text/plain) Apps Script가 사전 요청 없이 받는다
  const res = await fetch(TRACKING_URL, { method: 'POST', body: JSON.stringify(body), redirect: 'follow' });
  if (!res.ok) throw new Error(`서버 응답 ${res.status}`);
  return res.json();
}

const ERRORS = {
  blocked: '이 계정은 사용할 수 없습니다. 관리자에게 문의해 주세요.',
  'bad-credential': '구글 로그인을 확인하지 못했습니다. 다시 시도해 주세요.',
  'unknown-file': '알 수 없는 프로그램입니다. 공유 페이지에서 다시 눌러 주세요.',
  'not-configured': '기록 서버 설정이 아직 끝나지 않았습니다. 관리자에게 알려 주세요.',
};

/** 기록하고 이동. 로그인이 필요하면 false */
async function record(session) {
  show('기록하는 중…');
  let r;
  try {
    r = await callServer({ action: 'download', file: fileKey, session });
  } catch {
    show('');
    showFallback();
    return true;
  }
  if (r.ok && r.url) {
    show(fileKey === 'pdf' ? 'PDF 에디터로 이동합니다.' : 'Drive 다운로드 화면으로 이동합니다.');
    location.replace(r.url);
    return true;
  }
  if (r.error === 'signed-out') return false;
  show(ERRORS[r.error] || `기록하지 못했습니다 (${r.error || '알 수 없는 오류'})`, true);
  if (r.error !== 'blocked' && r.error !== 'unknown-file') showFallback();
  return true;
}

async function askLogin(notice = '') {
  show(notice || `${file.verb} 전에 Google 계정으로 로그인해 주세요.`, !!notice);
  if (inAppBrowser()) {
    show('카카오톡 등 앱 안의 브라우저에서는 구글 로그인을 쓸 수 없습니다. 메뉴에서 [다른 브라우저로 열기]를 눌러 Chrome·Edge·Safari로 열어 주세요.', true);
    return;
  }
  let google;
  try {
    google = await loadGoogle();
  } catch (e) {
    show(`${e.message}.`, true);
    showFallback();
    return;
  }
  google.accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    ux_mode: 'popup',
    callback: async ({ credential }) => {
      show('확인하는 중…');
      let r;
      try {
        r = await callServer({ action: 'login', credential, purpose: 'download' });
      } catch {
        show('');
        showFallback();
        return;
      }
      if (!r.ok) {
        show(ERRORS[r.error] || `로그인하지 못했습니다 (${r.error || '알 수 없는 오류'})`, true);
        return;
      }
      const expires = Date.now() + (r.expiresIn - 3600) * 1000;
      saveOwn({ session: r.session, email: r.user?.email || '', expires });
      // PDF 에디터로 가는 경우: 편집기에도 같은 로그인 정보를 넘겨 다시 로그인하지 않게 한다
      // (편집기는 서버가 사용자 목록의 허용 여부를 다시 확인하므로, 허용되지 않은 계정은 편집기에서 승인 요청 화면이 뜬다)
      if (fileKey === 'pdf') {
        try { localStorage.setItem('pdf-editor.session', JSON.stringify({ session: r.session, ...r.user, admin: false, expires })); } catch { /* 편집기에서 다시 로그인 */ }
      }
      $('#googleButton').replaceChildren();
      if (!(await record(r.session))) show('로그인을 확인하지 못했습니다. 새로고침 후 다시 시도해 주세요.', true);
    },
  });
  google.accounts.id.renderButton($('#googleButton'), { theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill', locale: 'ko', width: 280 });
}

async function start() {
  if (!file) {
    $('#title').textContent = '잘못된 링크';
    show(ERRORS['unknown-file'], true);
    return;
  }
  $('#title').textContent = `${file.label} ${file.verb}`;
  document.title = `${file.label} ${file.verb} · 배찌 도구모음`;
  if (!TRACKING_URL || !GOOGLE_CLIENT_ID) {
    location.replace(file.direct); // 기록 서버를 쓰지 않는 배포본: 바로 이동
    return;
  }
  // 편집기 로그인 → 다운로드 전용 로그인 순으로 시도
  const editor = getSession();
  if (editor && (await record(editor.session))) return;
  const own = ownSession();
  if (own) {
    if (await record(own.session)) return;
    clearOwn(); // 만료·위조된 로그인 정보
  }
  await askLogin();
}

start();
