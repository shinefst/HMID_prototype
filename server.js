const express = require('express');
const cors = require('cors');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('.'));

const API_KEY = process.env.BAZE_API_KEY || process.env.GEMINI_API_KEY;
const BASE_URL = 'https://factchat-cloud.mindlogic.ai/v1/gateway';
const MODEL = 'gemini-3.8-flash';

app.post('/api/gemini', async (req, res) => {
  const { type, payload } = req.body;
  const langName = { ko: '한국어', en: 'English', vi: 'Tiếng Việt' }[payload.lang] || '한국어';

  let prompt = '';

  if (type === 'meeting_update') {
    prompt = `다음은 진행 중인 회의 발화 기록입니다.
${payload.transcript}

반드시 아래 JSON 형식으로만 응답하세요. decided와 open은 각각 핵심만 최대 2개씩, 아주 짧게 작성하세요.
{
  "flow": "현재 회의 흐름을 ${langName}로 한 문장(30자 이내) 요약",
  "decided": [{ "title": "짧은 제목(${langName})", "text": "짧은 한 문장(${langName})" }],
  "open": [{ "title": "논의 주제(${langName})", "text": "짧은 한 문장(${langName})" }]
}`;
  } else if (type === 'word_info') {
    prompt = `회의 중 등장한 단어 "${payload.word}"를 15단어 이내로 쉽게 설명해 주세요. (참고 문맥: "${payload.context || ''}")
반드시 아래 JSON 형식으로만 응답하세요.
{
  "word": "${payload.word}",
  "translated": "${langName} 번역 단어",
  "koDef": "한국어 쉬운 뜻(1문장)",
  "langDef": "${langName} 쉬운 뜻(1문장)",
  "example": "회의에서 쓸 법한 짧은 한국어 예문(1문장)"
}`;
  } else if (type === 'question') {
    const speaker = payload.lang === 'ko' ? '팀원이' : '외국인 팀원이';
    prompt = `${speaker} 회의 중 "${payload.word}" 표현이나 내용을 더 정확히 이해하기 위해 질문하려 합니다. (참고 문맥: "${payload.context || ''}")
반드시 아래 JSON 형식으로만 응답하세요.
{
  "ko": "회의에서 바로 물어보기 자연스러운 정중한 한국어 질문 1문장 (해요체)",
  "translated": "위 질문의 ${langName} 번역",
  "pron": "${payload.lang === 'ko' ? '' : `위 한국어 질문의 로마자(${langName} 화자가 읽기 쉬운) 발음`}"
}`;
  } else if (type === 'explain') {
    prompt = `당신은 팀 프로젝트 회의 도우미입니다.
아래 [회의 맥락]을 참고하여 [선택한 내용]이 어떤 뜻인지 ${langName}로 알기 쉽게 1~2문장으로 핵심 풀이해 주세요.
어려운 전문 용어나 외래어가 포함되어 있다면 쉬운 일상 표현으로 풀어서 설명하세요.

반드시 아래 JSON 형식으로만 응답하세요.
{
  "result": "${langName}로 작성한 쉬운 설명(1~2문장)",
  "pron": ""
}

[회의 맥락]
${payload.context || '(아직 기록된 회의 내용 없음)'}

[선택한 내용]
"${payload.text}"`;
  } else if (type === 'translate') {
    prompt = `당신은 다국어 팀 프로젝트 회의의 실시간 통역 도우미입니다.
아래 [회의 맥락]을 참고하여 [번역할 문장]을 ${payload.from}에서 ${payload.to}로 자연스럽게 번역하세요.

[번역 규칙]
1. [회의 맥락]에 등장한 주제, 전공·실무 용어, 동음이의어(예: 취합, 자료, 시안, 공유 등)를 문맥에 가장 어울리는 표현으로 번역하세요.
2. 팀플 회의에서 팀원에게 바로 말하기 자연스러운 정중한 구어체(한국어인 경우 해요체)로 번역하세요.
3. 회의 내용을 임의로 덧붙이지 말고, [번역할 문장]의 의도만 정확히 옮기세요.
4. 반드시 아래 JSON 형식으로만 응답하세요.
{
  "result": "번역된 문장",
  "pron": "도착 언어(${payload.to})가 한국어일 때만 외국인이 읽을 수 있는 로마자 발음 표기, 한국어가 아니면 빈 문자열"
}

[회의 맥락]
${payload.context || '(아직 기록된 회의 내용 없음)'}

[번역할 문장]
"${payload.text}"`;
  } else {
    return res.status(400).json({ error: 'Invalid type' });
  }

  const fastTypes = ['word_info', 'translate', 'explain'];
  const primaryModel = fastTypes.includes(type) ? 'gemini-3.5-flash-lite' : MODEL;

  const callGateway = (modelName) => fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${API_KEY}`
    },
    body: JSON.stringify({
      model: modelName,
      messages: [
        { role: 'system', content: 'Reply with valid JSON only.' },
        { role: 'user', content: prompt }
      ],
      temperature: 0.2,
      max_tokens: 2048
    })
  });

  try {
    let response = await callGateway(primaryModel);
    if (!response.ok && primaryModel !== MODEL) {
      response = await callGateway(MODEL);
    }

    const raw = await response.json();
    if (!response.ok) {
      console.error('BAZE API 에러:', response.status, raw);
      return res.status(500).json({ error: raw });
    }

    const text = raw.choices?.[0]?.message?.content || '';
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('JSON 형식 아님: ' + text);
    res.json(JSON.parse(match[0]));
  } catch (err) {
    console.error('서버 오류:', err);
    res.status(500).json({ error: 'API 호출 실패' });
  }
});

// 사용 가능한 정확한 모델 ID 확인용 (http://localhost:3000/api/models)
app.get('/api/models', async (req, res) => {
  try {
    const r = await fetch(`${BASE_URL}/models/`, {
      headers: { 'Authorization': `Bearer ${API_KEY}` }
    });
    res.json(await r.json());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));