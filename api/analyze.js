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
필드: ok(신청 기간이나 행사 날짜가 하나라도 있으면 true, 날짜가 전혀 없으면 false), reason(ok가 false일 때 이유 한 줄), title(대괄호 태그·이모지 뺀 30자 이내 제목), type("강연"|"공모전"|"행사"|"기타" 중 하나), applyStart, applyEnd, eventDate(행사 첫날), eventEnd(여러 날 행사의 마지막 날, 하루짜리면 null), eventTime, place, target(참여 대상), link(공지에 적힌 https 주소), summary(핵심을 담은 45자 이내 한 줄 요약, 명사형으로 끝냄).
공지:
---
${text}
---`;
}

async function callGemini(model, key, prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
    }),
  });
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
  if (req.method === 'GET') {
    if (!key) return res.status(200).json({ ok: false, problem: 'GEMINI_API_KEY 환경 변수가 없어요. Vercel 설정에 넣고 Redeploy 해야 해요.' });
    const errors = [];
    for (const model of MODELS) {
      try {
        await callGemini(model, key, '{"ok":true} 이 JSON을 그대로 출력해');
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
  for (const model of MODELS) {          // 모델 하나가 실패하면 다음 모델로 다시 시도
    try {
      const result = await callGemini(model, key, prompt);
      return res.status(200).json(result);
    } catch (e) {
      errors.push(String(e.message || e));
    }
  }
  console.error('Gemini 실패:', errors);
  return res.status(502).json({ error: 'AI 요약에 실패했어요', detail: errors.map(s => s.slice(0, 200)) });
};
