/* multimodal: voice and multimodal agents, original drawings */
Object.assign(FIGS, {

multimodal_cascade:{ t:"Cascade or speech-to-speech", cap:"A cascade chains three steps, and each can be swapped. Claude takes text and image input and returns text, so it is the middle step. A speech-to-speech model takes audio in and gives audio out over one connection. The first design gives control and the second gives speed.",
  svg:S("mm1", 290, "Top lane: caller audio, speech to text, Claude, text to speech, caller audio. Bottom lane: caller audio, one speech-to-speech model, caller audio",
  T(20, 24, "Cascade: three steps, each one swappable", "b") +
  B(20, 44, 120, 56, "fill", ["Caller audio", "microphone"]) +
  B(170, 44, 130, 56, "box", ["Speech to text", "words and timing"]) +
  B(330, 44, 140, 56, "okf", ["Claude", "text, tools"]) +
  B(500, 44, 130, 56, "box", ["Text to speech", "voice audio"]) +
  B(650, 44, 100, 56, "fill", ["Caller", "speaker"]) +
  A("mm1", "M140 72 L164 72") + A("mm1", "M300 72 L324 72") + A("mm1", "M470 72 L494 72") + A("mm1", "M630 72 L644 72") +
  T(20, 148, "Speech-to-speech: one model hears and speaks", "b") +
  B(20, 168, 120, 56, "fill", ["Caller audio", "microphone"]) +
  B(200, 168, 360, 56, "sp", ["Realtime speech model", "OpenAI Realtime, Gemini Live"]) +
  B(650, 168, 100, 56, "fill", ["Caller", "speaker"]) +
  A("mm1", "M140 196 L194 196") + A("mm1", "M560 196 L644 196") +
  T(20, 262, "Claude models take text and image input and return text (models overview, read 2026-12-23).", "sm")) },

multimodal_turns:{ t:"One turn, with a barge-in", cap:"After the caller stops, the agent waits for the end of the turn, then runs speech to text and Claude, then speaks. If the caller talks over the agent, the loop cancels the reply, flushes unplayed audio and keeps only the words the caller actually heard in the history.",
  svg:S("mm2", 300, "Timeline: the caller speaks, the agent waits for the end of the turn, thinks, speaks, then the caller talks over it, the agent stops and keeps only the heard words",
  T(20, 64, "Caller", "b") + T(20, 174, "Agent", "b") +
  B(80, 46, 180, 44, "sp", ["Caller speaks", "a question"]) +
  B(560, 46, 180, 44, "sp", ["Caller talks over", "barge-in"]) +
  B(260, 156, 100, 44, "fill", ["Wait", "end of turn"]) +
  B(360, 156, 110, 44, "pr", ["Think", "STT, Claude"]) +
  B(470, 156, 90, 44, "okf", ["Speaks"]) +
  B(560, 156, 180, 44, "ka", ["Stops at once", "history keeps heard words"]) +
  A("mm2", "M650 90 L650 150", "ln dash") +
  A("mm2", "M80 270 L740 270") + T(740, 288, "time", "sm", "end") +
  T(262, 228, "silence threshold", "sm") + T(470, 228, "cancel, flush audio", "sm")) },

multimodal_frameworks:{ t:"Four ways to host a voice agent", cap:"The hosted APIs give you one speech model behind one connection. The two open-source frameworks give you the pipeline around the models: transport, voice activity detection, turn detection, interruption and plug-ins. Claude joins through the framework's LLM plug-in.",
  svg:S("mm3", 330, "OpenAI Realtime API and Gemini Live API on the left as hosted speech models; LiveKit Agents and Pipecat on the right as open-source frameworks that call Claude through an LLM plug-in",
  T(20, 26, "Hosted speech-to-speech APIs", "b") + T(400, 26, "Open-source voice frameworks", "b") +
  B(20, 40, 170, 72, "sp", ["OpenAI Realtime API", "gpt-realtime-2.1", "WebRTC, WebSocket"]) +
  B(210, 40, 170, 72, "sp", ["Gemini Live API", "gemini-live-1", "WebSocket, WebRTC"]) +
  B(400, 40, 170, 72, "okf", ["LiveKit Agents", "Apache 2.0", "AgentSession"]) +
  B(590, 40, 150, 72, "okf", ["Pipecat", "BSD-2", "Pipeline"]) +
  B(20, 156, 360, 56, "fill", ["One model hears and speaks", "you add tools and a server"]) +
  B(400, 156, 340, 56, "fill", ["Plug in STT, LLM and TTS, or a realtime model", "turn detection, interruption, telephony"]) +
  B(20, 252, 360, 56, "box", ["No separate reasoning step", "the speech model replies"]) +
  B(400, 252, 340, 56, "ka", ["Claude as the LLM step", "anthropic.LLM, AnthropicLLMService"]) +
  A("mm3", "M200 112 L200 150") + A("mm3", "M580 112 L580 150") +
  A("mm3", "M200 212 L200 246") + A("mm3", "M580 212 L580 246")) },

multimodal_budget:{ t:"A latency budget against one measured turn", cap:"Both bars run from the moment the caller stops speaking to the first sound from the agent. The top bar is the example budget in the code. The bottom bar is turn 1 of the offline demo, with fake speech components and a scripted Claude, so its numbers show the method, not a product's speed.",
  svg:S("mm4", 250, "Two stacked bars in milliseconds: an example budget of 1,250 split into endpointing 400, speech to text 100, Claude first token 300, first sentence 300, text to speech 150, and a measured demo turn of 961",
  T(20, 70, "Budget", "b") + T(20, 130, "Demo run", "b") +
  T(200, 46, "Endpoint wait", "sm", "middle") + T(325, 46, "STT", "sm", "middle") + T(425, 46, "Claude first token", "sm", "middle") + T(575, 46, "First sentence", "sm", "middle") + T(687, 46, "TTS", "sm", "middle") +
  B(100, 52, 200, 40, "fill", ["400"], false) + B(300, 52, 50, 40, "box", ["100"], false) + B(350, 52, 150, 40, "sp", ["300"], false) + B(500, 52, 150, 40, "ka", ["300"], false) + B(650, 52, 75, 40, "okf", ["150"], false) +
  B(100, 112, 150, 40, "fill", ["300"], false) + B(250, 112, 40, 40, "box", ["80"], false) + B(290, 112, 112, 40, "sp", ["224"], false) + B(402, 112, 123, 40, "ka", ["246"], false) + B(525, 112, 55, 40, "okf", ["110"], false) +
  T(20, 200, "Budget 1,250 ms in total. Demo turn 1: 961 ms from end of speech to first audio.", "sm") +
  T(20, 222, "Bar widths are drawn to the same scale. All values are in milliseconds.", "sm")) },

multimodal_handoff:{ t:"Handing a call to a person", cap:"Triggers are rules the harness checks on every turn, not a feeling of the model. A warm handoff sends a summary with the call so the caller does not repeat themselves. Recording is a separate switch that depends on consent.",
  svg:S("mm5", 290, "A live call feeds three escalation triggers into a handoff with a summary, then to a human agent; the call record and the recording consent control sit below",
  B(20, 56, 120, 56, "fill", ["Live call", "agent talking"]) +
  B(190, 16, 210, 40, "ka", ["Caller asks for a person"]) + B(190, 66, 210, 40, "ka", ["Tool failed twice"]) + B(190, 116, 210, 40, "ka", ["Sensitive request"]) +
  B(440, 56, 150, 56, "pr", ["Handoff", "summary, transcript"]) +
  B(630, 56, 110, 56, "okf", ["Human agent", "takes the call"]) +
  A("mm5", "M140 76 L184 40") + A("mm5", "M140 84 L184 86") + A("mm5", "M140 96 L184 132") +
  A("mm5", "M400 36 L434 76") + A("mm5", "M400 86 L434 84") + A("mm5", "M400 136 L434 96") + A("mm5", "M590 84 L624 84") +
  B(20, 204, 330, 56, "box", ["Call record", "transcript, timings, tool calls"]) +
  B(400, 204, 340, 56, "sp", ["Recording switch", "announce, store, set retention"]) +
  A("mm5", "M80 112 L80 198", "ln dash")) },

multimodal_inputs:{ t:"Three ways a file reaches Claude", cap:"An image goes in an image block and a PDF in a document block. Both take the same three sources. Base64 puts the bytes in the request, a URL makes Claude's side fetch it, and a file id points at an upload made once with the Files API. Put the picture or PDF before the question.",
  svg:S("mm6", 300, "Three sources, base64, url and Files API file id, feed an image block or a document block, which sit before the text question in one user message sent to the Messages API",
  T(20, 24, "Source", "b") + T(300, 24, "Content block", "b") + T(540, 24, "One user message", "b") +
  '<rect class="box" x="10" y="32" width="250" height="218" rx="10"/>' +
  B(20, 40, 230, 56, "fill", ["base64", "bytes inside the request"]) +
  B(20, 112, 230, 56, "fill", ["url", "Claude's side fetches it"]) +
  B(20, 184, 230, 56, "okf", ["file id", "Files API, upload once"]) +
  B(300, 60, 190, 56, "sp", ["image block", "JPEG, PNG, GIF, WebP"]) +
  B(300, 150, 190, 56, "pr", ["document block", "PDF, plain text"]) +
  B(540, 40, 200, 44, "box", ["1. image or document"]) +
  B(540, 96, 200, 44, "box", ["2. text: the question"]) +
  B(540, 152, 200, 56, "ka", ["Messages API", "claude-sonnet-5-5"]) +
  A("mm6", "M260 141 L294 96") + A("mm6", "M260 141 L294 176") +
  A("mm6", "M490 88 L534 62") + A("mm6", "M490 178 L534 70") +
  A("mm6", "M640 140 L640 148") +
  T(20, 282, "Any of the three sources can feed either block type.", "sm")) },

multimodal_extract:{ t:"An extraction pipeline with a safety net", cap:"The model is only the first step. Its JSON is checked against the schema, then against rules the document must obey, such as line amounts adding up to the total. A failure goes back to Claude once with the exact problems. A second failure goes to a person. Everything that passes is later scored against known answers.",
  svg:S("mm7", 300, "Invoice image goes to Claude with a schema, the reply is checked against the schema and business rules, a failure retries once with the errors, and a second failure goes to human review while passing results go to the table",
  B(20, 40, 120, 56, "fill", ["Invoice", "image or PDF"]) +
  B(170, 40, 140, 56, "ka", ["Claude", "image plus schema"]) +
  B(340, 40, 140, 56, "pr", ["Schema check", "types, fields"]) +
  B(510, 40, 120, 56, "pr", ["Rule check", "sums, formats"]) +
  B(650, 40, 90, 56, "okf", ["Table", "validated"]) +
  A("mm7", "M140 68 L164 68") + A("mm7", "M310 68 L334 68") + A("mm7", "M480 68 L504 68") + A("mm7", "M630 68 L644 68") +
  B(340, 150, 290, 48, "sp", ["Retry once", "send the exact failures back"]) +
  A("mm7", "M410 96 L410 144", "ln dash") + A("mm7", "M570 96 L570 144", "ln dash") +
  A("mm7", "M340 174 L240 174 L240 102", "ln dash") +
  B(340, 230, 290, 48, "ka", ["Second failure: human review", "keep the last answer and the errors"]) +
  A("mm7", "M485 198 L485 224") +
  T(20, 150, "Claude cannot cite", "sm") + T(20, 166, "images or scans:", "sm") + T(20, 182, "check values by rules.", "sm")) },

multimodal_cost:{ t:"Visual tokens by image size", cap:"Visual tokens are the width and height divided into 28 pixel patches. A standard-tier model shrinks big images to at most 1,568 tokens. A high-resolution model keeps more detail, up to 4,784, so the same photo can cost about three times as much. Values are from the vision page's table, read 2026-12-23.",
  svg:S("mm8", 330, "Bar chart of visual tokens for six image sizes on the standard and high-resolution tiers: 200 by 200 is 64 and 64, 1000 by 1000 is 1296 and 1296, 1920 by 1080 is 1560 and 2691, 2000 by 1500 is 1564 and 3888, 3840 by 2160 is 1560 and 4784",
  T(20, 24, "Visual tokens per image", "b") +
  (function(){ var rows = [["200x200", 64, 64], ["1000x1000", 1296, 1296], ["1920x1080", 1560, 2691], ["2000x1500", 1564, 3888], ["3840x2160", 1560, 4784]], k = 0.11, out = "";
    rows.forEach(function(r, i){ var y = 44 + i * 46;
      out += T(20, y + 22, r[0], "sm") + '<rect class="fill" x="110" y="' + y + '" width="' + Math.max(3, r[1] * k) + '" height="16" rx="3"/>' + T(116 + r[1] * k, y + 13, r[1].toLocaleString("en-US"), "sm");
      out += '<rect class="sp" x="110" y="' + (y + 19) + '" width="' + Math.max(3, r[2] * k) + '" height="16" rx="3"/>' + T(116 + r[2] * k, y + 32, r[2].toLocaleString("en-US"), "sm"); });
    return out; })() +
  '<rect class="fill" x="110" y="282" width="18" height="12" rx="3"/>' + T(134, 293, "Standard tier: long edge 1,568, at most 1,568 tokens", "sm") +
  '<rect class="sp" x="110" y="304" width="18" height="12" rx="3"/>' + T(134, 315, "High resolution: long edge 2,576, at most 4,784 tokens", "sm")) },

multimodal_eval:{ t:"Scoring an extraction against known answers", cap:"Each field of each document is compared with the known answer: text after trimming case and spaces, numbers within a small tolerance. The result is a field accuracy and a count of documents that are fully right. Failures always go to a person, and so does a small random sample of the passes.",
  svg:S("mm9", 290, "Extracted JSON and known answers feed a field comparison with exact text and numeric tolerance, producing field accuracy and exact documents, then failures and a random sample go to human review",
  B(20, 40, 150, 56, "fill", ["Extracted JSON", "one per document"]) +
  B(20, 130, 150, 56, "fill", ["Known answers", "written by a person"]) +
  B(230, 70, 200, 76, "pr", ["Compare field by field", "text: exact after trim", "numbers: within 0.01"]) +
  A("mm9", "M170 68 L224 98") + A("mm9", "M170 158 L224 118") +
  B(490, 30, 250, 56, "okf", ["Field accuracy", "76 of 78 in the demo"]) +
  B(490, 100, 250, 56, "okf", ["Documents exactly right", "4 of 5 in the demo"]) +
  A("mm9", "M430 100 L484 60") + A("mm9", "M430 116 L484 128") +
  B(490, 190, 250, 56, "ka", ["Human spot check", "every failure plus a seeded sample"]) +
  A("mm9", "M430 130 L484 210") +
  T(20, 276, "Wrong-but-valid answers pass every rule check, so only known answers can measure real accuracy.", "sm")) },

});
