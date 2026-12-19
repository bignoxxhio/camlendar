// 캠린더 AI 요약 서버 함수 (Vercel)
// 1) 앱이 공지 텍스트를 보내면
// 2) 이 함수가 Gemini API에 물어보고
// 3) 정리된 공지 정보(JSON)를 앱에 돌려준다.
// API 키는 코드에 쓰지 않고, Vercel 설정의 환경 변수 GEMINI_API_KEY에서 읽는다.
// 원칙: AI는 내용을 뽑고, 날짜 형식·순서 같은 검증은 코드가 한다.

const MODELS = [
  process.env.GEMINI_MODEL,   // 필요하면 Vercel 설정에서 모델 이름을 직접 지정
  'gemini-flash-latest',      // 일반 Flash (판단이 더 정확)
  'gemini-flash-lite-latest', // 가벼운 모델 (붐빌 때 대신)
  'gemini-3.5-flash-lite',
  'gemini-3.7-flash',
].filter(Boolean);

function buildPrompt(text, today) {
  return `너는 대학생을 위해 학교 단톡방 공지를 읽고 정리하는 도우미야. 아래 공지를 읽고 JSON 객체 하나만 출력해.
오늘 날짜: ${today}. 연도가 없으면 오늘 기준으로 가장 자연스러운 연도로 해석해("다음 주 화요일", "내일" 같은 표현도 오늘 기준으로 계산). 날짜는 YYYY-MM-DD, 시간은 24시간 HH:MM. 없는 값은 null.

필드:
- isNotice: 학교·학생 대상 공지면 true, 잡담·인사처럼 공지가 아니면 false
- kind: 학생이 할 행동 기준으로 하나만 고름
  "deadline" = 기한 안에 신청·지원·제출·설문·회수 등 해야 할 일이 있음
  "event" = 신청 없이 그 날짜·기간에 가거나 이용하면 되는 행사·특강·공간 개방
  "info" = 읽고 알기만 하면 됨 (결과 발표, 선거 공고, 제휴 안내, 투표율, 광고 등)
- title: 대괄호 태그·단체명·이모지를 뺀 20자 안팎의 짧은 제목
- summary: 핵심 한 줄 (35자 이내, 명사형으로 끝냄)
- bullets: 꼭 알아야 할 내용 최대 3개 (각 30자 이내)
- dates: 공지에 나온 날짜 목록. 각 항목 {label, type, start, end, time, endTime, conditional, calendar}
  label: "지원 마감", "신청 마감", "행사", "서류 발표", "면접", "이용 기간", "회수 마감" 같은 짧은 이름
  type: "deadline"(무언가를 해야 하는 마감일) | "event"(행사·참석일) | "period"(여러 날 이용 가능한 기간) | "step"(발표·결과 등 확인할 날)
  start/end: 기간이면 시작과 끝, 하루면 end는 null. "~ 11월 21일까지"처럼 끝만 있으면 start에 그 날짜
  time/endTime: 시간이 있으면 HH:MM. "18:00~09:00"처럼 다음 날로 넘어가도 적힌 그대로
  conditional: "합격 시 면접"처럼 조건부 일정이면 true
  calendar: 학생 캘린더에 표시할 가치가 있으면 true. 마감·행사·발표·면접·짧은 이용 기간은 true. 활동 기간, 제휴·할인 기간, 수업·사업 운영 기간처럼 몇 주~몇 달씩 이어져서 캘린더를 가리기만 하는 참고용 기간은 false
- place: 장소 (여러 곳이면 쉼표로)
- target: 참여 대상
- how: 신청·참여 방법 한 줄 (예: "구글폼 제출", "이메일 제출", "카드뉴스 QR", "현장 방문", "신청 필요 없음")
- link: 공지에 적힌 신청·상세 https 주소 하나 (문의용 채널 주소는 제외)
- contact: 문의처 한 줄 (인스타 계정, 카카오톡 채널, 이메일 등. 개인 휴대폰 번호는 넣지 말 것)
- notes: 예외·주의사항 최대 3개 (예: "12/12(토) 07:30~18:00 사용 금지")
- hasImage: "카드뉴스 참고", "QR코드"처럼 사진에만 있는 정보가 있으면 true
- isAd: 학교 밖 업체의 광고면 true

공지:
---
${text}
---`;
}

const pad = n => String(n).padStart(2, '0');
// '2026.12.22', '12/22', '12월 22일' 같은 다양한 날짜 표기를 YYYY-MM-DD로 맞춘다
function normDate(v, today) {
  if (!v) return null;
  const s = String(v);
  let m = s.match(/(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/);
  let y, mo, d;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else {
    m = s.match(/(\d{1,2})\s*[-./월]\s*(\d{1,2})/);
    if (!m) return null;
    mo = +m[1]; d = +m[2]; y = +today.slice(0, 4);
    const cand = new Date(y, mo - 1, d), base = new Date(today);
    if ((cand - base) / 864e5 < -120) y += 1; // 넉 달 넘게 지난 날짜면 내년으로 본다
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}
function normTime(v) {
  if (!v) return null;
  const s = String(v);
  let m = s.match(/(\d{1,2}):(\d{2})/);
  if (m) return `${pad(+m[1] % 24)}:${m[2]}`;
  m = s.match(/(오후|PM|pm)?\s*(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분)?/);
  if (m) { let h = +m[2]; if (m[1] && h < 12) h += 12; return `${pad(h)}:${pad(+(m[3] || 0))}`; }
  return null;
}
const str = (v, n = 80) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
const arr = (v, n, len) => (Array.isArray(v) ? v.map(x => str(x, len)).filter(Boolean).slice(0, n) : []);
// 배열이나 한 번 더 감싼 객체로 와도 알맹이만 꺼낸다
function unwrap(r) {
  if (Array.isArray(r)) r = r.find(x => x && typeof x === 'object') || {};
  if (r && typeof r === 'object' && !('title' in r) && !('kind' in r)) {
    const inner = Object.values(r).find(x => x && typeof x === 'object' && !Array.isArray(x));
    if (inner) return unwrap(inner);
  }
  return r || {};
}
const TYPES = ['deadline', 'event', 'period', 'step'];
function normalize(raw, today) {
  const r = unwrap(raw);
  const dates = (Array.isArray(r.dates) ? r.dates : []).map(d => {
    if (!d || typeof d !== 'object') return null;
    let start = normDate(d.start, today), end = normDate(d.end, today);
    if (!start && end) { start = end; end = null; }
    if (!start) return null;
    if (end && end < start) end = null;           // 끝이 시작보다 빠르면 버린다
    if (end === start) end = null;
    let type = TYPES.includes(d.type) ? d.type : 'event';
    if (type === 'period' && !end) type = 'event';
    return { label: str(d.label, 16) || (type === 'deadline' ? '마감' : '일정'), type, start, end, time: normTime(d.time), endTime: normTime(d.endTime), conditional: !!d.conditional, calendar: d.calendar !== false && !(type !== 'deadline' && end && (new Date(end) - new Date(start)) / 864e5 > 21) };
  }).filter(Boolean).slice(0, 8);
  let kind = ['deadline', 'event', 'info'].includes(r.kind) ? r.kind : 'info';
  if (kind === 'deadline' && !dates.some(d => d.type === 'deadline')) kind = dates.length ? 'event' : 'info';
  if (kind === 'event' && !dates.length) kind = 'info';
  const link = typeof r.link === 'string' && /^https:\/\//.test(r.link.trim()) ? r.link.trim() : null;
  return {
    isNotice: r.isNotice !== false,
    kind, title: str(r.title, 40) || '제목 없는 공지', summary: str(r.summary, 60),
    bullets: arr(r.bullets, 3, 60), dates,
    place: str(r.place), target: str(r.target), how: str(r.how), link, contact: str(r.contact),
    notes: arr(r.notes, 3, 80), hasImage: !!r.hasImage, isAd: !!r.isAd,
  };
}

async function callGemini(model, key, prompt, ms = 12000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
    }),
    signal: ctl.signal,
  }).catch(e => { throw new Error(`${model}: ${e.name === 'AbortError' ? '시간 초과' : e.message}`); }).finally(() => clearTimeout(timer));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data.error && data.error.message) || res.statusText;
    throw new Error(`${model}: ${res.status} ${msg}`);
  }
  const out = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  return JSON.parse(out.replace(/^```json\s*|```$/g, '').trim());
}

const SAMPLE = '[소프트웨어융합대학 학생회 LINK] #43\n안녕하십니까, 제10대 소프트웨어융합대학 학생회 LINK입니다.\n기말고사 기간 동안 오픈스페이스를 제공합니다.\n🗓 제공 기간\n- 12/09(화) ~ 12/18(금)\n✨️ 제공 장소\n- 융합교육관 305, 306, 307호\n📢 유의사항\n- 제공된 강의실은 매일 18:00 ~ 09:00에만 사용 가능합니다.\n- 306호의 경우 월요일은 19시 이후부터 사용 가능합니다.\n- 12일 토요일은 전 강의실 07:30 ~ 18:00까지 사용 금지\n* 문의사항\nLINK 인스타그램 @hyu_computing';

module.exports = async function handler(req, res) {
  const key = (process.env.GEMINI_API_KEY || '').trim();

  // 진단용: /api/analyze?test=1 → 예시 공지를 실제로 정리해 본 결과
  if (req.method === 'GET' && req.query && req.query.test) {
    if (!key) return res.status(200).json({ ok: false, problem: 'GEMINI_API_KEY 환경 변수가 없어요.' });
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const errors = [];
    for (const model of MODELS) {
      try { const t0 = Date.now(); const raw = await callGemini(model, key, buildPrompt(SAMPLE, today)); return res.status(200).json({ model, ms: Date.now() - t0, result: normalize(raw, today), raw, tried: errors }); }
      catch (e) { errors.push(String(e.message || e).slice(0, 200)); }
    }
    return res.status(200).json({ ok: false, errors });
  }
  // 진단용: /api/analyze → 연결 상태 (키 값은 절대 보여 주지 않음)
  if (req.method === 'GET') {
    if (!key) return res.status(200).json({ ok: false, problem: 'GEMINI_API_KEY 환경 변수가 없어요. Vercel 설정에 넣고 Redeploy 해야 해요.' });
    const errors = [];
    for (const model of MODELS) {
      try { await callGemini(model, key, '{"ok":true} 이 JSON을 그대로 출력해'); return res.status(200).json({ ok: true, model, keyPrefix: key.slice(0, 3), tried: errors }); }
      catch (e) { errors.push(String(e.message || e).slice(0, 300)); }
    }
    return res.status(200).json({ ok: false, keyPrefix: key.slice(0, 3), keyLength: key.length, errors });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST만 가능해요' });
  if (!key) return res.status(500).json({ error: 'GEMINI_API_KEY가 설정되지 않았어요' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const text = String((body && body.text) || '').slice(0, 5000);
  const today = /^\d{4}-\d{2}-\d{2}$/.test(body && body.today) ? body.today : new Date().toISOString().slice(0, 10);
  if (text.trim().length < 15) return res.status(400).json({ error: '공지 내용이 너무 짧아요' });

  const prompt = buildPrompt(text, today);
  const errors = [];
  const t0 = Date.now();
  const tryModel = async model => {
    try { return { ...normalize(await callGemini(model, key, prompt), today), model, ms: Date.now() - t0 }; }
    catch (e) { errors.push(String(e.message || e)); throw e; }
  };
  // 가장 빠른 답을 쓰려고 앞의 두 모델에 동시에 물어본다
  try { return res.status(200).json(await Promise.any(MODELS.slice(0, 2).map(tryModel))); } catch (e) { /* 다음 모델로 */ }
  for (const model of MODELS.slice(2)) {
    if (Date.now() - t0 > 20000) break;
    try { return res.status(200).json(await tryModel(model)); } catch (e) { /* 다음 모델 */ }
  }
  console.error('Gemini 실패:', errors);
  return res.status(502).json({ error: 'AI 요약에 실패했어요', detail: errors.map(s => s.slice(0, 200)) });
};
module.exports.normalize = normalize;
