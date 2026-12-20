// 캠린더 AI 요약 서버 함수 (Vercel)
// 1) 앱이 공지 텍스트를 보내면
// 2) 이 함수가 Gemini API에 물어보고
// 3) 정리된 일정 정보(JSON)를 앱에 돌려준다.
// API 키는 코드에 쓰지 않고, Vercel 설정의 환경 변수 GEMINI_API_KEY에서 읽는다.

const MODELS = [
  process.env.GEMINI_MODEL,   // 필요하면 Vercel 설정에서 모델 이름을 직접 지정
  'gemini-flash-lite-latest', // 가볍고 빠른 모델 — 공지 정리에는 충분하고 덜 붐빔
  'gemini-3.5-flash-lite',    // 구글이 안내한 대체 모델
  'gemini-flash-latest',      // 붐비지 않을 때 쓰는 일반 Flash
  'gemini-3.7-flash',
].filter(Boolean);

function buildPrompt(text, today) {
  return `너는 대학 공지를 일정으로 정리하는 도우미야. 아래 카카오톡 공지에서 일정 정보를 뽑아 JSON 객체 하나만 출력해.
오늘 날짜: ${today}. 연도가 없으면 오늘 이후 가장 가까운 날짜로 해석해. 날짜는 YYYY-MM-DD, 시간은 24시간 HH:MM. 없는 값은 null.
규칙: '금일·오늘'은 오늘, '내일'은 오늘+1일. 날짜 옆 요일이 날짜와 안 맞으면 날짜 숫자를 믿어. '2026.12.29', '12월 29일', '12/29(화)', 'DEC 29' 모두 날짜야.
신청(접수·등록·모집·사전등록) 기간은 applyStart~applyEnd, 실제로 참석하는 날(행사·특강·OT·시상식·본선·발표회)은 eventDate야. 행사 날짜가 여러 개면 학생이 직접 가는 첫 일정을 고르고, 결과 발표일은 행사가 아니야.
'선착순'·'정원 마감 시'처럼 마감일이 없으면 applyEnd는 행사 전날로 둬. link는 신청 링크(구글폼·네이버폼·신청 페이지)를 고르고 인스타그램·카카오 채널·줌 주소는 신청 링크가 없을 때만 써.
필드: ok(신청 기간이나 행사 날짜가 하나라도 있으면 true, 날짜가 전혀 없으면 false), reason(ok가 false일 때 이유 한 줄), title(대괄호 태그·이모지 뺀 30자 이내 제목), type("강연"|"공모전"|"행사"|"기타" 중 하나), applyStart, applyEnd, eventDate(행사 첫날), eventEnd(여러 날 행사의 마지막 날, 하루짜리면 null), eventTime, place, target(참여 대상), link(공지에 적힌 https 주소), summary(핵심을 담은 45자 이내 한 줄 요약, 명사형으로 끝냄).
공지:
---
${text}
---`;
}

// 모델이 항상 같은 모양의 JSON을 내도록 형식을 지정한다
const S = { type: 'STRING', nullable: true };
const SCHEMA = {
  type: 'OBJECT',
  properties: {
    ok: { type: 'BOOLEAN' }, reason: S, title: { type: 'STRING' },
    type: { type: 'STRING', enum: ['강연', '공모전', '행사', '기타'] },
    applyStart: S, applyEnd: S, eventDate: S, eventEnd: S, eventTime: S,
    place: S, target: S, link: S, summary: S,
  },
  required: ['ok', 'title', 'type', 'applyStart', 'applyEnd', 'eventDate', 'eventEnd', 'eventTime', 'place', 'target', 'link', 'summary'],
};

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
    if ((cand - base) / 864e5 < -60) y += 1; // 두 달 넘게 지난 날짜면 내년으로 본다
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
// 배열이나 한 번 더 감싼 객체로 와도 알맹이만 꺼낸다
function unwrap(r) {
  if (Array.isArray(r)) r = r.find(x => x && typeof x === 'object') || {};
  if (r && typeof r === 'object' && !('title' in r) && !('applyEnd' in r) && !('eventDate' in r)) {
    const inner = Object.values(r).find(x => x && typeof x === 'object');
    if (inner) return unwrap(inner);
  }
  return r || {};
}
function normalize(raw, today) {
  const r = unwrap(raw);
  const o = {
    title: String(r.title || '').trim().slice(0, 40),
    type: ['강연', '공모전', '행사', '기타'].includes(r.type) ? r.type : '기타',
    applyStart: normDate(r.applyStart, today), applyEnd: normDate(r.applyEnd, today),
    eventDate: normDate(r.eventDate, today), eventEnd: normDate(r.eventEnd, today),
    eventTime: normTime(r.eventTime),
    place: r.place || null, target: r.target || null,
    link: typeof r.link === 'string' && /^https:\/\//.test(r.link) ? r.link : null,
    summary: r.summary || null,
  };
  if (!o.applyEnd && o.applyStart && !o.eventDate) o.applyEnd = o.applyStart;
  o.ok = !!(o.applyEnd || o.eventDate);          // 날짜가 하나라도 있으면 등록 가능
  o.reason = o.ok ? null : (r.reason || '공지에서 날짜를 찾지 못했어요.');
  return o;
}

async function callGemini(model, key, prompt, schema = false, ms = 9000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1, ...(schema ? { responseSchema: SCHEMA } : {}) },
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

module.exports = async function handler(req, res) {
  const key = (process.env.GEMINI_API_KEY || '').trim();

  // 진단용: 브라우저에서 /api/analyze 주소를 그냥 열면 연결 상태를 보여 준다 (키 값은 절대 보여 주지 않음)
  if (req.method === 'GET' && req.query && req.query.test) {
    if (!key) return res.status(200).json({ ok: false, problem: 'GEMINI_API_KEY 환경 변수가 없어요.' });
    const today = new Date().toISOString().slice(0, 10);
    const sample = '[특강] 포트폴리오 작성법 특강\n일시: 12/23 14:00\n장소: 제1공학관 201호\n신청: 12/19 ~ 12/22 (구글폼)\nhttps://forms.gle/test';
    const errors = [];
    for (const model of MODELS) {
      try { const t0 = Date.now(); const raw = await callGemini(model, key, buildPrompt(sample, today)); return res.status(200).json({ model, ms: Date.now() - t0, raw, result: normalize(raw, today), tried: errors }); }
      catch (e) { errors.push(String(e.message || e).slice(0, 200)); }
    }
    return res.status(200).json({ ok: false, errors });
  }
  if (req.method === 'GET') {
    if (!key) return res.status(200).json({ ok: false, problem: 'GEMINI_API_KEY 환경 변수가 없어요. Vercel 설정에 넣고 Redeploy 해야 해요.' });
    const errors = [];
    for (const model of MODELS) {
      try {
        await callGemini(model, key, '{"ok":true} 이 JSON을 그대로 출력해', false);
        return res.status(200).json({ ok: true, model, keyPrefix: key.slice(0, 3), tried: errors });
      } catch (e) { errors.push(String(e.message || e).slice(0, 300)); }
    }
    return res.status(200).json({ ok: false, keyPrefix: key.slice(0, 3), keyLength: key.length, errors });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST만 가능해요' });
  if (!key) return res.status(500).json({ error: 'GEMINI_API_KEY가 설정되지 않았어요' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const text = String((body && body.text) || '').slice(0, 4000);
  const today = /^\d{4}-\d{2}-\d{2}$/.test(body && body.today) ? body.today : new Date().toISOString().slice(0, 10);
  if (text.trim().length < 15) return res.status(400).json({ error: '공지 내용이 너무 짧아요' });

  const prompt = buildPrompt(text, today);
  const errors = [];
  const t0 = Date.now();
  const tryModel = async model => {
    try { return { ...normalize(await callGemini(model, key, prompt), today), model, ms: Date.now() - t0 }; }
    catch (e) { errors.push(String(e.message || e)); throw e; }
  };
  // 구글 서버가 붐비면(503·429) 실패할 수 있어서 여러 번에 나눠 물어본다
  //  1차: 앞의 두 모델에 동시에 → 2차: 나머지 모델에 동시에 → 3차: 잠깐 쉬고 앞의 두 모델에 다시
  const wave = list => Promise.any(list.map(tryModel));
  const waves = [MODELS.slice(0, 2), MODELS.slice(2), MODELS.slice(0, 2)];
  for (let w = 0; w < waves.length; w++) {
    if (!waves[w].length || Date.now() - t0 > 19000) continue;
    if (w === 2) await new Promise(r => setTimeout(r, 1500));
    try { return res.status(200).json(await wave(waves[w])); } catch (e) { /* 다음 차례로 */ }
  }
  console.error('Gemini 실패:', errors);
  return res.status(502).json({ error: 'AI 요약에 실패했어요', detail: errors.map(s => s.slice(0, 200)) });
};
