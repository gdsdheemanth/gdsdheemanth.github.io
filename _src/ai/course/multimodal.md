This section is for the reader who has built text agents and now has to make one that talks, listens or reads a scan. A data engineer meets this in three places: a support line that must answer in about a second, a pipeline that turns invoices and screenshots into rows, and an interview question that starts "how would you build a voice agent?". The section assumes you know the agent loop from [Tool use and function calling](#tools), the Messages API from [The Claude platform for agent builders](#claudeplatform) and the checking habits from [Evaluation](#eval).

The method is the same in every topic. Claude comes first wherever Claude fits, the free-model path from [Building agents with real models](#realmodels) comes second, and every claim about a product comes from that product's own documentation. Claude is not a speech model: the Claude documentation read for this section lists text and image input and text output, and no audio. So a voice agent built on Claude is a cascade, with a speech-to-text step before Claude and a text-to-speech step after it, and the hosted speech-to-speech APIs from OpenAI and Google are the alternative. You need Python 3.12 or newer. No key is needed to read: the voice loop in group 1 ran offline with fake speech components and a scripted Claude, and no paid call was made.

**What you will be able to do afterwards**

- Explain the cascade and speech-to-speech designs, and say where Claude fits in each.
- Build a voice loop with turn detection, barge-in (the caller talking over the agent), a latency tracker and tool calls during a call, and test it with scripted calls.
- Compare the OpenAI Realtime API, the Gemini Live API, LiveKit Agents and Pipecat from their official documentation, and wire Claude into the two frameworks.
- Set a latency budget, find the stage that breaks it and describe the technical controls for recording consent and handoff to a person.
- Send images, PDFs and documents to Claude and Gemini, reuse files, ask for citations, and evaluate multimodal outputs (group 2).

**The big picture**

A voice agent is a streaming pipeline with a deadline. Audio frames arrive every 20 milliseconds, a turn detector decides when the caller has finished, the model produces words, and a voice speaks them while the pipeline keeps listening in case the caller cuts in. A data engineer will recognise the shape: the frames are events, the latency budget is an SLO, barge-in is task cancellation, and the call record is an event log that tests can replay. Vision and documents are the other half of the section: the same agent loop, with pictures and pages as inputs instead of sound.

> **Tip:** How the examples were checked. The official documentation of Anthropic, OpenAI, Google, LiveKit and Pipecat was read on 2026-12-23, and package names, class names, event names, parameter names and model ids were copied from it. Python code ran with Python 3.12 and `anthropic` 2.14.0 from the practice environment, against a scripted fake Messages server. The framework and SDK snippets were import-checked and constructed in a throwaway environment (`livekit-agents` 1.9.7, `pipecat-ai` 1.19.0, `openai` 3.75.0, `google-genai` 3.12.0) with dummy keys, and no hosted voice service was called. Each topic says what ran and what was only read. Products change fast, so treat every table as dated.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Voice agents

A phone call is the hardest place to put an agent, because the user cannot scroll back, cannot see a spinner and will talk over a slow answer. The three topics in this group follow one call from the inside out. The first builds the loop that listens, decides when a turn is over, asks Claude, speaks and stops when interrupted. The second looks at the products that host that loop (two hosted speech APIs and two open-source frameworks) and at where the time goes. The third makes the loop testable and operable, with scripted calls, metrics, recording controls and handoff to a person.

Group 2 leaves sound behind and covers images, PDFs, documents and video as inputs.

### Voice agent architectures

::: plain
Think of a call-centre agent with a headset. They listen until you have finished a thought, think for a moment, then answer in a calm voice, and if you interrupt they stop and listen. A voice agent does the same with software. The simplest design is a relay: one program turns your speech into text, Claude reads the text and writes a reply, and a third program reads the reply aloud. The other design is one model that hears and speaks directly, with no text step in the middle.
:::

**Two shapes.** A cascade chains three steps: speech to text (STT), a language model, and text to speech (TTS). A speech-to-speech model takes audio in and gives audio out, over one connection. OpenAI's Realtime API and Google's Gemini Live API are of the second kind.

[[fig:multimodal_cascade]]

| | Cascade | Speech-to-speech |
| --- | --- | --- |
| Parts you run | STT, LLM, TTS and the loop between them | One connection to the model, plus your tools |
| Where Claude fits | The middle step, with text in and text out | Not in the audio path |
| Swapping a part | Change one step, for example the voice | Change the model |
| What you can read | A transcript at every step | Transcripts only if the API gives them |
| Network hops | Three services, each adds delay | One service |

**What Claude supports, exactly.** The models overview (read 2026-12-23) says that all current Claude models support text and image input, text output, multilingual capabilities and tool use. The features overview lists vision and PDF support and no audio feature. For a voice agent, Claude is therefore the reasoning step of a cascade: it gets the transcript as text and returns text that a TTS service speaks. Haiku 5.5 (`claude-haiku-5-5`) is described on the same page as the fastest model in the lineup and as suited to latency-sensitive tasks, which is the kind of job a voice turn is. The capabilities object of the Models API reports which thinking settings a model accepts, so read it before choosing how much a voice model should think.

**Turn taking.** The loop must decide when the caller has finished. Voice activity detection (VAD) only says whether a frame contains speech. Endpointing waits for a stretch of silence and calls the turn over. A short wait cuts people off and a long wait feels slow. The products expose the same knobs: Pipecat's `VADParams(stop_secs=0.2)` is documented with 0.2 seconds as its default, LiveKit has `endpointing` with `min_delay` and `max_delay` and a turn detector model, OpenAI offers `server_vad` (with `silence_duration_ms`) and `semantic_vad` (with `eagerness`), and Gemini's `automatic_activity_detection` has `silence_duration_ms`. A smarter endpoint also asks whether the sentence is finished. The demo below does it with a small rule: after "and", wait longer.

**Barge-in.** When speech arrives while the agent is thinking or talking, the loop must do four things in order: cancel the reply task, stop and flush the audio that has not played, work out which words the caller actually heard, and keep only those words in the history. Pipecat's interruptions page says the same: only spoken text is committed to context. OpenAI's Realtime guide describes the matching step for a WebSocket client, which stops playback and sends `conversation.item.truncate` with the played time so the unplayed part is removed from the conversation.

[[fig:multimodal_turns]]

**Phones.** A call over the phone network reaches your code through a SIP trunk (LiveKit and Pipecat both document SIP) or through a telephony provider's WebSocket media stream (Pipecat documents Twilio, Telnyx, Plivo and Exotel), and the audio is narrowband. OpenAI's WebSocket guide lists G.711 formats at 8 kHz (`audio/pcmu` and `audio/pcma`), and the Gemini documentation says 8 kHz telephony input is supported.

**The loop in code.** The files below are a complete cascade, small enough to read in one sitting. `voicecall.py` holds the detector, a fake TTS speaker, a latency tracker and the agent. It calls Claude through the Anthropic SDK with streaming, cuts the stream into sentences and queues each sentence to the speaker as soon as it is complete, so speech starts before Claude has finished writing. The model id is `claude-haiku-5-5`, no `temperature` is sent, and the only tool is `lookup_order`.

```python
# voicecall.py: a cascade voice loop (fake speech-to-text and text-to-speech; the model is any Anthropic client)
import asyncio, dataclasses, json, re, time
import httpx2 as httpx
import anthropic

FRAME_MS = 20                      # the loop is driven by 20 ms audio frames
MODEL = "claude-haiku-5-5"
SYSTEM = "You are a phone agent for a shop. Reply in short spoken sentences. No markdown."
TOOLS = [{"name": "lookup_order", "description": "Look up an order by id.",
          "input_schema": {"type": "object", "properties": {"order_id": {"type": "string"}}, "required": ["order_id"]}}]
BUDGET_MS = {"endpointing": 400, "stt_final": 100, "llm_first_token": 300, "first_sentence": 300, "tts_first_audio": 150}
INCOMPLETE = {"and", "but", "or", "to", "the", "a", "my", "is", "with", "uh", "um", "so"}
SENTENCE_END = re.compile(r"[.!?](\s|$)")
now_ms = lambda: time.perf_counter() * 1000

@dataclasses.dataclass
class Frame:
    speech: bool
    word: str | None = None        # the fake speech-to-text attaches a word to the first frame of each word

class EndpointDetector:
    """Ends a turn after min_ms of silence, or after max_ms when the last word sounds unfinished."""
    def __init__(self, min_ms=300, max_ms=900, check_complete=True):
        self.min_ms, self.max_ms, self.check_complete = min_ms, max_ms, check_complete
        self.words, self.silence = [], 0
    def feed(self, f):
        if f.speech:
            self.silence = 0
            if f.word: self.words.append(f.word)
            return None
        if not self.words: return None
        self.silence += FRAME_MS
        last = self.words[-1].lower().strip(".,?!")
        wait = self.max_ms if (self.check_complete and last in INCOMPLETE) else self.min_ms
        if self.silence >= wait:
            text, self.words, self.silence = " ".join(self.words), [], 0
            return text

class Tracker:
    def __init__(self): self.t = {}
    def mark(self, turn, name, at=None): self.t.setdefault(turn, {}).setdefault(name, at if at is not None else now_ms())
    def stages(self, turn):
        m = self.t[turn]
        pairs = {"endpointing": ("user_stop", "endpoint"), "stt_final": ("endpoint", "stt_final"),
                 "llm_first_token": ("stt_final", "llm_first_token"), "first_sentence": ("llm_first_token", "first_sentence"),
                 "tts_first_audio": ("first_sentence", "first_audio")}
        out = {k: m[b] - m[a] for k, (a, b) in pairs.items() if a in m and b in m}
        out["total"] = m["first_audio"] - m["user_stop"] if "first_audio" in m else None
        return out
    def report(self):
        for turn in sorted(self.t):
            s = self.stages(turn)
            row = "  ".join(f"{k}={v:4.0f}{'!' if k in BUDGET_MS and v > BUDGET_MS[k] else ' '}" for k, v in s.items() if v is not None)
            print(f"turn {turn}: {row}   (! = over its budget)")

class Speaker:
    """Fake text to speech: first audio after TTFB seconds, then 4 characters per 20 ms frame (sped up for the demo)."""
    TTFB, CHARS_PER_FRAME = 0.09, 4
    def __init__(self, on_first_audio):
        self.turn_played_ms, self.heard, self.on_first_audio = 0, [], on_first_audio
    async def say(self, sentence):
        await asyncio.sleep(self.TTFB)
        spoken = 0
        try:
            for i in range(0, len(sentence), self.CHARS_PER_FRAME):
                await asyncio.sleep(FRAME_MS / 1000)
                if spoken == 0: self.on_first_audio()
                spoken = i + self.CHARS_PER_FRAME
                self.turn_played_ms += FRAME_MS
        finally:
            heard = sentence[:spoken]
            if spoken < len(sentence): heard = heard.rsplit(" ", 1)[0]     # cut at a word boundary
            self.heard.append(heard)

class Agent:
    def __init__(self, client, *, smart_turn=True, min_silence_ms=300, tool_delay=0.12, min_interrupt_ms=60, stt_lag=0.08):
        self.client, self.tool_delay, self.min_interrupt_ms, self.stt_lag = client, tool_delay, min_interrupt_ms, stt_lag
        self.detector = EndpointDetector(min_ms=min_silence_ms, check_complete=smart_turn)
        self.tracker, self.history, self.log, self.tool_calls = Tracker(), [], [], []
        self.turn, self.speech_run, self.last_speech, self.resp, self.pending = 0, 0, 0.0, None, False
        self.speaker = Speaker(lambda: self.tracker.mark(self.turn, "first_audio"))
        self.t0 = now_ms()
        self.orders = {"A-1042": {"status": "shipped", "eta": "Friday"}}
    def event(self, kind, data=None): self.log.append((round(now_ms() - self.t0), kind, data))
    @property
    def busy(self): return self.pending or (self.resp is not None and not self.resp.done())

    def on_frame(self, f):
        if f.speech:
            self.last_speech, self.speech_run = now_ms(), self.speech_run + 1
            if self.busy and self.speech_run * FRAME_MS >= self.min_interrupt_ms:
                self.resp.cancel(); self.event("barge_in")
        else:
            self.speech_run = 0
        text = self.detector.feed(f)
        if text:
            self.turn, self.pending = self.turn + 1, True
            self.tracker.mark(self.turn, "user_stop", self.last_speech)
            self.tracker.mark(self.turn, "endpoint")
            asyncio.create_task(self.run_turn(self.turn, text))

    async def run_turn(self, turn, text):
        await asyncio.sleep(self.stt_lag)                          # fake speech-to-text: final transcript arrives late
        self.tracker.mark(turn, "stt_final"); self.event("user", text)
        if self.history and self.history[-1]["role"] == "user":    # an interrupted turn left no assistant message
            self.history[-1]["content"] += " " + text
        else:
            self.history.append({"role": "user", "content": text})
        self.resp, self.pending = asyncio.create_task(self.respond(turn)), False

    async def run_tool(self, name, args):
        self.event("tool", (name, args)); self.tool_calls.append((name, args))
        await asyncio.sleep(self.tool_delay)
        return self.orders.get(args.get("order_id"), {"error": "not found"})

    async def respond(self, turn):
        self.speaker.turn_played_ms, self.speaker.heard = 0, []
        q = asyncio.Queue()
        async def play():
            while (s := await q.get()) is not None: await self.speaker.say(s)
        player, msgs = asyncio.create_task(play()), list(self.history)
        try:
            while True:
                buf, first, sentences = "", True, 0
                async with self.client.messages.stream(model=MODEL, max_tokens=300, system=SYSTEM, tools=TOOLS, messages=msgs) as s:
                    async for piece in s.text_stream:
                        if first: self.tracker.mark(turn, "llm_first_token"); first = False
                        buf += piece
                        while (m := SENTENCE_END.search(buf)):
                            sentence, buf = buf[:m.end()].strip(), buf[m.end():]
                            self.tracker.mark(turn, "first_sentence"); q.put_nowait(sentence)
                    if buf.strip(): self.tracker.mark(turn, "first_sentence"); q.put_nowait(buf.strip())
                    final = await s.get_final_message()
                msgs.append({"role": "assistant", "content": [
                    {"type": "text", "text": b.text} if b.type == "text" else {"type": "tool_use", "id": b.id, "name": b.name, "input": b.input}
                    for b in final.content]})
                if final.stop_reason != "tool_use": break
                results = [{"type": "tool_result", "tool_use_id": b.id, "content": json.dumps(await self.run_tool(b.name, b.input))}
                           for b in final.content if b.type == "tool_use"]
                msgs.append({"role": "user", "content": results})
            q.put_nowait(None); await player
            self.history[:] = msgs
            self.event("agent", " ".join(self.speaker.heard))
        except asyncio.CancelledError:
            player.cancel()
            await asyncio.gather(player, return_exceptions=True)
            heard = " ".join(self.speaker.heard).strip()
            if heard: self.history.append({"role": "assistant", "content": heard})   # keep only what the caller heard
            self.event("agent_cut_off", heard)
            raise
```

`voicesim.py` supplies a scripted caller and a scripted Claude. The Claude side is a mock HTTP transport that streams real Messages API server-sent events (`message_start`, `content_block_delta` and the rest) with small delays, so the SDK's streaming and tool-use parsing run for real. Only the model is fake.

```python
# voicesim.py: a scripted caller and a scripted Claude, so the loop runs offline
import asyncio, dataclasses, json, time
import httpx2 as httpx
import anthropic
from voicecall import Agent, Frame, FRAME_MS, MODEL

# ---------- scripted caller and scripted Claude ----------
@dataclasses.dataclass
class Say:
    text: str
    barge_after_ms: int | None = None      # start talking once the agent has played this much audio in its turn
    pause_ms: int = 200                    # otherwise wait for the agent to go quiet, then this long
    gap_after: dict = dataclasses.field(default_factory=dict)   # extra silence after a given word, in ms

async def caller(agent, script, mic):
    for u in script:
        if u.barge_after_ms is not None:
            while not (agent.busy and agent.speaker.turn_played_ms >= u.barge_after_ms): await asyncio.sleep(0.005)
        else:
            while agent.busy or agent.detector.words: await asyncio.sleep(0.005)
            await asyncio.sleep(u.pause_ms / 1000)
        for w in u.text.split():
            mic.extend([Frame(True, w)] + [Frame(True)] * 4 + [Frame(False)])
            mic.extend([Frame(False)] * (u.gap_after.get(w.strip(".,?!").lower(), 0) // FRAME_MS))
        while mic: await asyncio.sleep(0.005)
    while agent.busy or agent.detector.words or agent.turn == 0 or not agent.history: await asyncio.sleep(0.005)
    while agent.busy: await asyncio.sleep(0.005)

def sse(event, data): return f"event: {event}\ndata: {json.dumps(data)}\n\n".encode()

def scripted_claude(script, ttft=0.15, per_piece=0.03):
    """script: one entry per model call; an entry is a list of ('text', str) or ('tool', name, input)."""
    calls = []
    async def handler(request):
        calls.append(json.loads(request.content))
        blocks = script[len(calls) - 1]
        async def body():
            yield sse("message_start", {"type": "message_start", "message": {"id": "msg_x", "type": "message", "role": "assistant", "model": MODEL,
                      "content": [], "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 60, "output_tokens": 1}}})
            await asyncio.sleep(ttft)
            for i, b in enumerate(blocks):
                if b[0] == "text":
                    yield sse("content_block_start", {"type": "content_block_start", "index": i, "content_block": {"type": "text", "text": ""}})
                    for w in b[1].split(" "):
                        await asyncio.sleep(per_piece)
                        yield sse("content_block_delta", {"type": "content_block_delta", "index": i, "delta": {"type": "text_delta", "text": w + " "}})
                else:
                    yield sse("content_block_start", {"type": "content_block_start", "index": i, "content_block": {"type": "tool_use", "id": f"toolu_{len(calls)}", "name": b[1], "input": {}}})
                    yield sse("content_block_delta", {"type": "content_block_delta", "index": i, "delta": {"type": "input_json_delta", "partial_json": json.dumps(b[2])}})
                yield sse("content_block_stop", {"type": "content_block_stop", "index": i})
            stop = "tool_use" if blocks[-1][0] == "tool" else "end_turn"
            yield sse("message_delta", {"type": "message_delta", "delta": {"stop_reason": stop, "stop_sequence": None}, "usage": {"output_tokens": 30}})
            yield sse("message_stop", {"type": "message_stop"})
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=body())
    client = anthropic.AsyncAnthropic(api_key="fake-key", http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    return client, calls

async def run_call(script, claude_script, **agent_kw):
    client, calls = scripted_claude(claude_script)
    agent, mic = Agent(client, **agent_kw), []
    task = asyncio.create_task(caller(agent, script, mic))
    start, n = time.perf_counter(), 0
    while not task.done():                                          # the microphone: one frame every 20 ms
        agent.on_frame(mic.pop(0) if mic else Frame(False)); n += 1
        await asyncio.sleep(max(0, start + n * FRAME_MS / 1000 - time.perf_counter()))
    for _ in range(30): agent.on_frame(Frame(False)); await asyncio.sleep(FRAME_MS / 1000)
    agent.calls = calls
    return agent
```

```python
# demo.py
import asyncio
from voicecall import *
from voicesim import *

CALLER = [Say("Hi, what are your opening hours?"),
          Say("Actually, where is order A-1042?", barge_after_ms=300),
          Say("Thanks, that is all and goodbye.", gap_after={"and": 500})]
CLAUDE = [[("text", "We are open from nine to five on weekdays. On Saturdays we close at one. We are closed on Sundays and public holidays.")],
          [("text", "Let me check that."), ("tool", "lookup_order", {"order_id": "A-1042"})],
          [("text", "Order A-1042 shipped yesterday and arrives on Friday. Anything else?")],
          [("text", "You are welcome. Goodbye!")]]

async def main():
    a = await run_call(CALLER, CLAUDE)
    for t, kind, data in a.log: print(f"{t:5d} ms  {kind:<14} {data}")
    a.tracker.report()
    print("history roles:", [m["role"] for m in a.history], "| model calls:", len(a.calls), "| temperature sent:", "temperature" in a.calls[0])
    print("assistant message kept for the cut-off turn:", a.history[1]["content"])
asyncio.run(main())
```

The demo ran as follows. The caller asks for opening hours, talks over the answer 300 ms into it, asks about an order, and ends with a sentence that has a pause after "and".

```text
 1281 ms  user           Hi, what are your opening hours?
 2280 ms  barge_in       None
 2281 ms  agent_cut_off  We are open from nine to five on weekdays. On Saturdays we close
 3181 ms  user           Actually, where is order A-1042?
 3465 ms  tool           ('lookup_order', {'order_id': 'A-1042'})
 4535 ms  agent          Let me check that. Order A-1042 shipped yesterday and arrives on Friday. Anything else?
 6301 ms  user           Thanks, that is all and goodbye.
 6852 ms  agent          You are welcome. Goodbye!
turn 1: endpointing= 300   stt_final=  80   llm_first_token= 224   first_sentence= 246   tts_first_audio= 110   total= 961    (! = over its budget)
turn 2: endpointing= 300   stt_final=  80   llm_first_token= 187   first_sentence=  92   tts_first_audio= 115   total= 776    (! = over its budget)
turn 3: endpointing= 300   stt_final=  80   llm_first_token= 186   first_sentence=  62   tts_first_audio= 111   total= 739    (! = over its budget)
history roles: ['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'assistant'] | model calls: 4 | temperature sent: False
assistant message kept for the cut-off turn: We are open from nine to five on weekdays. On Saturdays we close
```

Three things matter in the output. The first reply was cut after "On Saturdays we close", and that is what the history kept, so the next model call does not believe the caller heard the holidays. The second turn spoke "Let me check that." while the tool ran. In the third turn the detector waited out the 500 ms pause after "and" and delivered one sentence. The timings are real wall-clock measurements of the fake components, so they show the method and not the speed of any product.

> **Pitfall:** Splitting on a full stop breaks on "3.5" and "Dr." and sends half a number to the voice. Production loops use a sentence splitter, or ask the model to avoid abbreviations in spoken text.

> **Tip:** Checked against the official documentation on 2026-12-23: the Claude models and features overviews, the OpenAI Realtime guides (overview, conversations, voice activity detection, WebSocket), the Gemini Live API pages (overview, capabilities, tools), the LiveKit turns, telephony and Anthropic plug-in pages and the Pipecat speech input, interruptions and telephony pages. The Python code ran with `anthropic` 2.14.0 against the scripted server. No hosted speech service, STT or TTS vendor was called.

::: deeper
**Why a cascade is still common.** Each step is a market of interchangeable services, so you can choose the STT that handles your accents, the voice your brand needs and the Claude model that follows your policy. You also get text at every boundary, which is what logs, redaction, evaluation and guardrails need. The cost is the sum of three delays and three failure modes. A speech-to-speech model removes two hops, and some of the transcript, but gives you less control of each part.

**Echo and false interruptions.** If the microphone hears the speaker, the agent interrupts itself. Echo is usually handled at the client or at the telephony edge, and the LiveKit pages name noise-cancellation options (Krisp on the telephony page, ai-coustics in the quickstart). A cough or "mm-hm" should not stop the agent either. LiveKit has `min_words`, `false_interruption_timeout` and `resume_false_interruption`, and Pipecat has `MinWordsUserTurnStartStrategy(min_words=3)` and mute strategies. The demo uses the simplest rule, 60 ms of speech.

**Cost shape.** Each turn sends the whole history to Claude again, and the system prompt and tool list repeat. Prompt caching reuses such a prefix (see [prompt caching](#claudeplatform)). Keep spoken replies short, because the voice cannot start a sentence that has not been written.

> **Interview:** "Cascade or speech-to-speech for a support line?" Start from the requirements. If the line needs strict policy control, a transcript for audit, a specific voice and a model that follows a long prompt well, use a cascade with Claude as the reasoning step. If the priority is the most natural turn taking with the least code, try a speech-to-speech API and accept less control. Then say how you would decide: build a scripted call suite and compare both on task success, time to first audio and cost per call.
:::

::: check
?? Why is Claude the middle step of a cascade and not a voice model?
The Claude documentation read for this section lists text and image input and text output for all current models, and no audio. Speech has to be turned into text before Claude and back into audio after it.

?? What does the history keep when the caller interrupts, and why?
Only the words that were actually played. Keeping the whole planned reply would tell the model that the caller heard things they never heard.

?? Why does the detector wait longer after "and"?
A pause after a connecting word usually means the sentence is not finished. Waiting up to the maximum delay avoids cutting the caller into two turns.
:::

::: resources
- Docs: [Claude models overview](https://platform.claude.com/docs/en/about-claude/models/overview) · input and output modalities, Haiku 5.5, ids
- Docs: [Claude message streaming](https://platform.claude.com/docs/en/build-with-claude/streaming) · server-sent events used in the demo
- Docs: [OpenAI Realtime: managing conversations](https://developers.openai.com/api/docs/guides/realtime-conversations) · interruption and truncation
- Docs: [LiveKit: turn detection and interruptions](https://docs.livekit.io/agents/logic/turns) · modes, endpointing and interruption options
- Docs: [Pipecat: speech input and turn detection](https://docs.pipecat.ai/pipecat/learn/speech-input) · VAD parameters and turn strategies
- Docs: [Pipecat: interruptions](https://docs.pipecat.ai/pipecat/fundamentals/interruptions) · what is cancelled and what is committed
- Video: [Building AI Voice Agents for Production](https://www.youtube.com/watch?v=mwL5Yzg6UJE) · DeepLearningAI, building voice agents for production
- Video: [Engineering voice agents: Latency, quality, and scale - Rishabh Bhargava, Together AI](https://www.youtube.com/watch?v=N7b1PJc7SFc) · AI Engineer, voice agent latency, quality and scale
:::

### Realtime APIs and voice frameworks

::: plain
Imagine two ways to put on a phone service. You can hire a full-service interpreter who listens and answers in one go, and you only decide what they may look up for the caller. Or you can rent a studio and bring your own transcriber, writer and voice actor, with a crew that handles the microphones, the cues and the phone lines. The first is a hosted realtime API. The second is a voice framework.
:::

**Four options.** The table lists what each product's documentation says about itself (read 2026-12-23).

| | OpenAI Realtime API | Gemini Live API | LiveKit Agents | Pipecat |
| --- | --- | --- | --- | --- |
| Kind | Hosted speech-to-speech | Hosted speech-to-speech | Open-source framework | Open-source framework |
| Licence | Hosted service | Hosted service | Apache 2.0 | BSD-2 |
| Model id seen in docs | `gpt-realtime-2.1` | `gemini-live-1` | Your choice of STT, LLM, TTS or realtime model | Your choice of services |
| Connection | WebRTC (browser), WebSocket (server) | WebSocket (`BidiGenerateContent`), WebRTC on the Live Interactions API | LiveKit room, SIP trunks | Daily, WebRTC, provider WebSockets, SIP |
| Claude | Not in the audio path | Not in the audio path | `anthropic.LLM` in `livekit-plugins-anthropic` | `AnthropicLLMService` |
| Tool call event | `response.function_call_arguments.done` | `message.tool_call` | `@function_tool()` | `FunctionSchema` with a handler |

[[fig:multimodal_frameworks]]

**OpenAI Realtime API.** The overview says browsers connect with WebRTC and servers with WebSocket, and a server mints a short-lived client secret with `POST /v1/realtime/client_secrets` so the real key never reaches the browser. The session is configured with `session.update`; turn detection lives at `session.audio.input.turn_detection` with `server_vad` (`threshold`, `prefix_padding_ms`, `silence_duration_ms`) or `semantic_vad` (`eagerness`), and `create_response` and `interrupt_response` are the switches for answering and cancelling automatically. Function calls arrive in `response.done` and, once the arguments are complete, as `response.function_call_arguments.done`. You answer with a `conversation.item.create` item of type `function_call_output` carrying the `call_id`, then send `response.create`. The code below uses the `openai` SDK's `client.realtime.connect`.

```python
# hosted_openai.py: OpenAI Realtime over WebSocket with the openai SDK (docs-checked, not run against the service)
import asyncio, base64, json
from openai import AsyncOpenAI

client = AsyncOpenAI()                      # reads OPENAI_API_KEY from the environment
SESSION = {
    "type": "realtime", "model": "gpt-realtime-2.1",
    "instructions": "You are a phone agent for a shop. Reply in short spoken sentences.",
    "audio": {
        "input": {"turn_detection": {"type": "semantic_vad", "eagerness": "auto", "create_response": True, "interrupt_response": True}},
        "output": {"format": {"type": "audio/pcm", "rate": 24000}, "voice": "marin"},
    },
    "tools": [{"type": "function", "name": "lookup_order", "description": "Look up an order by id.",
               "parameters": {"type": "object", "properties": {"order_id": {"type": "string"}}, "required": ["order_id"]}}],
    "tool_choice": "auto",
}

async def call(mic, speaker, run_tool):
    """mic: async iterator of 24 kHz PCM bytes. speaker: play(bytes), stop(), played_ms(). run_tool(name, args) -> dict."""
    async with client.realtime.connect(model="gpt-realtime-2.1") as conn:
        await conn.session.update(session=SESSION)
        async def send_audio():
            async for chunk in mic:
                await conn.input_audio_buffer.append(audio=base64.b64encode(chunk).decode())
        sender, item_id = asyncio.create_task(send_audio()), None
        async for event in conn:
            if event.type == "response.output_audio.delta":
                item_id = event.item_id
                speaker.play(base64.b64decode(event.delta))
            elif event.type == "input_audio_buffer.speech_started" and item_id:
                speaker.stop()                                            # on a WebSocket the client stops playback ...
                await conn.conversation.item.truncate(item_id=item_id, content_index=0, audio_end_ms=speaker.played_ms())   # ... and truncates
            elif event.type == "response.function_call_arguments.done":   # wait for the full arguments before parsing
                result = await run_tool(event.name, json.loads(event.arguments))
                await conn.conversation.item.create(item={"type": "function_call_output", "call_id": event.call_id, "output": json.dumps(result)})
                await conn.response.create()
        sender.cancel()
```

**Gemini Live API.** The Live API page lists `gemini-live-1` (a turn-based conversational model), `gemini-live-duplex-1` (full duplex, on `v1beta`) and `gemini-4-live`, among others. The SDK tutorial pins `http_options={"api_version": "v1beta"}`, because the SDK defaults to `v1`. Input is raw 16-bit PCM at 16 kHz and output is 24 kHz. Automatic VAD is configured under `realtime_input_config`, and `server_content.interrupted` tells the client to discard queued audio. A function declared with `"behavior": "NON_BLOCKING"` lets the conversation continue while it runs, and a response can carry `scheduling` of `INTERRUPT`, `WHEN_IDLE` or `SILENT`. The capabilities page limits audio-only sessions to 15 minutes, so a long call needs the session management techniques that page links to.

```python
# hosted_gemini.py: Gemini Live API with google-genai (docs-checked, not run against the service)
import asyncio
from google import genai
from google.genai import types

client = genai.Client(http_options={"api_version": "v1beta"})       # the Live API needs v1beta; key from the environment
CONFIG = types.LiveConnectConfig(
    response_modalities=["AUDIO"],
    system_instruction="You are a phone agent for a shop. Reply in short spoken sentences.",
    tools=[{"function_declarations": [{"name": "lookup_order", "description": "Look up an order by id.", "behavior": "NON_BLOCKING",
            "parameters": {"type": "object", "properties": {"order_id": {"type": "string"}}, "required": ["order_id"]}}]}],
    realtime_input_config=types.RealtimeInputConfig(automatic_activity_detection=types.AutomaticActivityDetection(
        disabled=False, start_of_speech_sensitivity=types.StartSensitivity.START_SENSITIVITY_LOW,
        end_of_speech_sensitivity=types.EndSensitivity.END_SENSITIVITY_LOW, prefix_padding_ms=20, silence_duration_ms=100)),
    input_audio_transcription=types.AudioTranscriptionConfig(),
    output_audio_transcription=types.AudioTranscriptionConfig(),
)

async def call(mic, speaker, run_tool):
    """mic: async iterator of 16 kHz PCM bytes. The model answers with 24 kHz PCM."""
    async with client.aio.live.connect(model="gemini-live-1", config=CONFIG) as session:
        async def send_audio():
            async for chunk in mic:
                await session.send_realtime_input(audio=types.Blob(data=chunk, mime_type="audio/pcm;rate=16000"))
        sender = asyncio.create_task(send_audio())
        async for message in session.receive():
            content = message.server_content
            if content and content.interrupted:                         # the server cancelled and discarded the reply
                speaker.stop()
            if content and content.model_turn:
                for part in content.model_turn.parts:
                    if part.inline_data: speaker.play(part.inline_data.data)
            if message.tool_call:
                responses = [types.FunctionResponse(id=fc.id, name=fc.name, response={"result": await run_tool(fc.name, dict(fc.args))})
                             for fc in message.tool_call.function_calls]
                await session.send_tool_response(function_responses=responses)
        sender.cancel()
```

**LiveKit Agents.** A worker registers a session handler with `AgentServer` and `@server.rtc_session`, and each call runs an `AgentSession` with an `Agent` that holds instructions and tools. Turn detection has five documented modes (the turn detector model, `"realtime_llm"`, `"vad"`, `"stt"` and `"manual"`). Install Claude with `uv add "livekit-agents[anthropic]~=1.8"`.

```python
# hosted_livekit.py: LiveKit Agents with Claude as the LLM step (docs-checked, constructed offline, no room joined)
from livekit import agents
from livekit.agents import Agent, AgentServer, AgentSession, RunContext, function_tool, inference
from livekit.plugins import anthropic

class Shop(Agent):
    def __init__(self):
        super().__init__(instructions="You are a phone agent for a shop. Reply in short spoken sentences.")

    @function_tool()
    async def lookup_order(self, context: RunContext, order_id: str) -> dict:
        """Look up an order by id.

        Args:
            order_id: The order id, for example A-1042.
        """
        return {"status": "shipped", "eta": "Friday"}      # a read-only lookup: user speech may interrupt it

server = AgentServer()

@server.rtc_session(agent_name="shop")
async def entrypoint(ctx: agents.JobContext):
    session = AgentSession(
        # stt=..., tts=...: pick plug-ins or model strings from https://docs.livekit.io/agents/models
        llm=anthropic.LLM(model="claude-haiku-5-5"),          # pass the model: the plug-in's documented default is claude-sonnet-4-6
        turn_handling={
            "turn_detection": inference.TurnDetector(),
            "endpointing": {"min_delay": 0.4, "max_delay": 2.0},
            "interruption": {"mode": "adaptive", "min_words": 1, "false_interruption_timeout": 2.0, "resume_false_interruption": True},
        },
    )
    await session.start(room=ctx.room, agent=Shop())

if __name__ == "__main__":
    agents.cli.run_app(server)
```

**Pipecat.** A bot is a `Pipeline` of processors in order: transport input, STT, the user aggregator (which owns VAD and turn strategies), the LLM, TTS, transport output and the assistant aggregator. Install Claude with `uv add "pipecat-ai[anthropic]"`. The docs call the runner class `PipelineWorker`; `PipelineTask` and `PipelineRunner` also import in 1.19.0.

```python
# hosted_pipecat.py: Pipecat 1.19 pipeline with Claude as the LLM step (docs-checked, built offline, no transport)
from pipecat.audio.vad.silero import SileroVADAnalyzer
from pipecat.audio.vad.vad_analyzer import VADParams
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.worker import PipelineWorker
from pipecat.pipeline.task import PipelineParams
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.aggregators.llm_response_universal import LLMContextAggregatorPair, LLMUserAggregatorParams
from pipecat.services.anthropic.llm import AnthropicLLMService

def build_worker(transport, stt, tts, api_key):
    llm = AnthropicLLMService(api_key=api_key, settings=AnthropicLLMService.Settings(
        model="claude-haiku-5-5", system_instruction="You are a phone agent for a shop. Reply in short spoken sentences."))
    context = LLMContext()
    user_agg, assistant_agg = LLMContextAggregatorPair(
        context, user_params=LLMUserAggregatorParams(vad_analyzer=SileroVADAnalyzer(params=VADParams(stop_secs=0.2))))
    pipeline = Pipeline([transport.input(), stt, user_agg, llm, tts, transport.output(), assistant_agg])   # order matters
    return PipelineWorker(pipeline, params=PipelineParams(enable_metrics=True, enable_usage_metrics=True))
```

**What ran.** The OpenAI session payload was validated against the SDK's `RealtimeSessionCreateRequest` model, the Gemini configuration object was built, the LiveKit agent, tool and `AgentSession` were constructed, and the Pipecat pipeline and `PipelineWorker` were built with stand-in processors for the transport, STT and TTS. The two `call` functions also ran against fake connection objects that replayed audio, interruption and tool-call events, to check that the handlers use the right fields. No hosted service was reached, so the wire behaviour is as documented, not observed.

> **Pitfall:** Defaults drift. The LiveKit Anthropic page documents `claude-sonnet-4-6` as the plug-in default, Pipecat's `AnthropicLLMService` documents the same default, LiveKit's OpenAI page documents `gpt-realtime` and its Gemini page documents `gemini-2.5-flash-native-audio-preview-12-2025`, while the vendors' own pages list `gpt-realtime-2.1` and `gemini-live-1`. Always pass the model id explicitly and pin the package version.

**The latency budget.** Time to first audio is the gap between the caller's last sound and the agent's first sound. In a cascade it is the sum of the stages, and the loop above measures each one with a `Tracker`. The budget values below are targets chosen for the demo, not vendor figures.

[[fig:multimodal_budget]]

`experiments.py` changes one thing at a time and prints the stages of the first turn:

```python
# experiments.py: change one thing at a time and read the stage that moves
import asyncio
from voicecall import *
from voicesim import *

ONE = [Say("Hi, what are your opening hours?")]
SHORT = [[("text", "We are open nine to five on weekdays. We close at one on Saturdays.")]]
LONG_FIRST = [[("text", "We are open from nine in the morning until five in the afternoon on every weekday except public holidays, and later in summer. We close at one on Saturdays.")]]

async def trial(label, script=SHORT, tts_ttfb=0.09, **agent_kw):
    Speaker.TTFB = tts_ttfb
    a = await run_call(ONE, script, **agent_kw)
    s = a.tracker.stages(1)
    print(f"{label:<28}" + " ".join(f"{k}={v:4.0f}{'!' if k in BUDGET_MS and v > BUDGET_MS[k] else ' '}" for k, v in s.items()))

async def main():
    await trial("baseline")
    await trial("slow text to speech", tts_ttfb=0.30)
    await trial("long first sentence", script=LONG_FIRST)
    await trial("cautious end of turn", min_silence_ms=700)
asyncio.run(main())
```

```text
baseline                    endpointing= 300  stt_final=  80  llm_first_token= 218  first_sentence= 216  tts_first_audio= 111  total= 926 
slow text to speech         endpointing= 300  stt_final=  80  llm_first_token= 187  first_sentence= 214  tts_first_audio= 321! total=1102 
long first sentence         endpointing= 300  stt_final=  80  llm_first_token= 189  first_sentence= 676! tts_first_audio= 111  total=1356 
cautious end of turn        endpointing= 700! stt_final=  80  llm_first_token= 186  first_sentence= 216  tts_first_audio= 111  total=1294 
```

A slow TTS moves only `tts_first_audio`. A long first sentence moves `first_sentence`, because the voice cannot start until the sentence is complete. A cautious endpoint moves `endpointing`. The first levers are therefore a short first sentence in the system prompt, a fast model, a shorter wait with a completeness check, and streaming everywhere. The Claude documentation lists prompt caching, which reuses a cached prefix "to reduce processing time and cost", and fast mode, which gives more output tokens per second on supported models at premium pricing; check which models support it before relying on it.

**Tool calls during a call.** A caller hears silence while a tool runs. Four documented behaviours help. The demo's loop speaks the text that Claude wrote before the tool call ("Let me check that.") while the tool runs. Gemini's `NON_BLOCKING` functions keep the conversation moving. Pipecat's `@tool_options(cancel_on_interruption=False, timeout_secs=30)` lets a call finish after an interruption. LiveKit keeps a tool running when the caller interrupts, lets a short read-only tool check `speech_handle.interrupted`, and offers `context.disallow_interruptions()` for actions that cannot be rolled back, such as a payment. The Claude documentation also lists async tools, which answer a slow tool call at once and send the result later; only its description was read for this section.

> **Tip:** Checked against the official documentation on 2026-12-23: OpenAI Realtime (overview, conversations, voice activity detection, WebSocket), Gemini Live (overview, SDK tutorial, capabilities, tools), LiveKit (overview, quickstart, Anthropic, OpenAI Realtime and Gemini Live plug-ins, turns, tools) and Pipecat (quickstart, Anthropic service, speech input, function calling, metrics). Versions used: `livekit-agents` 1.9.7, `pipecat-ai` 1.19.0, `openai` 3.75.0, `google-genai` 3.12.0, `anthropic` 2.14.0. No prices or vendor latency figures are quoted because none were read.

::: deeper
**Hosted or framework.** A hosted API is the shortest path to a demo and puts turn taking, voice and model with one vendor. A framework gives control, and brings the work of running and scaling workers and choosing three vendors. LiveKit's docs describe an agent server that handles dispatch, job execution, load balancing and graceful shutdown, which is the part a team would otherwise write. Pipecat describes Pipecat Cloud for hosting and also supports self-hosting.

**Session limits shape the design.** Google's page says audio-only sessions last 15 minutes and audio plus video sessions 2 minutes unless you use its session management, and gives a 128k-token context for native-audio-output models and 32k for the others. A voice agent that can outlast its session must save state outside the model: the transcript, the order id, what was promised.

**On-prem note.** Both frameworks are open source, but the STT, TTS and LLM they call are usually hosted services. A fully on-prem stack needs self-hosted models for all three steps, which the pages read here do not cover.

**Realtime models inside frameworks.** LiveKit lets a realtime model replace the whole pipeline (`openai.realtime.RealtimeModel`, `google.realtime.RealtimeModel`) and keeps its tools, handoffs and telephony; its `modalities` option can request text output for use with a separate TTS. Pipecat has realtime services for OpenAI and Gemini Live as well. The framework then supplies the transport and call control, and the vendor supplies the voice.

> **Interview:** "Your voice agent answers in 2.5 seconds and callers hang up. What do you do?" Measure first: log end of speech, final transcript, first token, first sentence and first audio for each turn, and look at the 95th percentile, not the mean. Then cut the largest stage: shorten the endpoint with a completeness check, switch to a faster model and shorter replies, stream and speak the first sentence at once, cache the stable prompt prefix, and cover tool waits with a spoken filler. Re-test with scripted calls so the fix does not break barge-in.
:::

::: check
?? Where does Claude sit when you use LiveKit Agents or Pipecat?
In the LLM step of the pipeline, through `anthropic.LLM` (LiveKit) or `AnthropicLLMService` (Pipecat). Speech to text and text to speech are separate steps.

?? Why does the demo speak a sentence before the first tool call finishes?
Claude writes "Let me check that." before it asks for the tool. The loop sends each finished sentence to the voice at once, so the tool wait is covered by speech.

?? Why pass the model id explicitly to a framework plug-in?
The documented defaults differ from the models the vendors list today, so relying on a default can silently pick an older model.
:::

::: resources
- Docs: [OpenAI Realtime API guide](https://developers.openai.com/api/docs/guides/realtime) · connection methods, sessions, sub-guides
- Docs: [Gemini Live API](https://aistudio.google.com/docs/live-api) · models, formats, endpoints
- Docs: [Gemini Live API: tools](https://aistudio.google.com/docs/live-api/tools) · function calling and `NON_BLOCKING`
- Docs: [LiveKit Agents](https://docs.livekit.io/agents/) · framework overview, Apache 2.0
- Docs: [LiveKit: Anthropic plug-in](https://docs.livekit.io/agents/models/llm/anthropic) · Claude as the LLM step
- Docs: [Pipecat](https://docs.pipecat.ai/) · framework overview, BSD-2
- Docs: [Pipecat: Anthropic LLM service](https://docs.pipecat.ai/api-reference/server/services/llm/anthropic) · `AnthropicLLMService`
- Video: [Building voice agents with OpenAI - Dominik Kundel, OpenAI](https://www.youtube.com/watch?v=iXhba366fQc) · AI Engineer, building voice agents with OpenAI
- Video: [Build a real-time voice AI agent with Gemini Live API](https://www.youtube.com/watch?v=pFc-HcUgFgY) · Google Cloud Tech, a real-time voice agent with the Gemini Live API
- Video: [Master Voice AI Agents with LiveKit: Full Course](https://www.youtube.com/watch?v=n-hCOsVQQgA) · LiveKit, a full course on voice agents with LiveKit
:::

### Testing and operating voice agents

::: plain
A pilot does not learn to land by flying passengers. They run a checklist, practise in a simulator, and the plane keeps a flight recorder for the day something goes wrong. A voice agent needs the same three things: scripted calls that replay the same conversation every time, numbers that show where the seconds go, and clear rules for recording a call and for passing it to a person.
:::

**What to measure.** Averages hide the bad calls, so record each turn and look at percentiles. The table pairs each metric with where the documentation says to find it.

| Metric | What it tells you | Where to get it |
| --- | --- | --- |
| End of speech to first audio | What the caller feels | Pipecat `UserBotLatencyObserver` (`on_latency_measured`), or your own tracker as in the demo |
| Endpoint and transcript delay | Turn detection cost | LiveKit `EOUMetrics.end_of_utterance_delay` and `transcription_delay` |
| Time to first token | The model step | LiveKit `LLMMetrics.ttft`; Pipecat TTFAT |
| Time to first audio byte | The voice step | LiveKit `TTSMetrics.ttfb`; Pipecat TTFB and TTFA |
| Interruptions per call | Whether replies are too long or the endpoint too eager | Your call log, as in the demo |
| Tool failures and handoffs | Task success | Your call log and tool results |
| Tokens and characters per call | Cost | Pipecat usage metrics (`enable_usage_metrics=True`); LiveKit `session.usage` |

LiveKit documents per-plug-in `metrics_collected` listeners and a `session_usage_updated` event, and says the session-level `metrics_collected` event is deprecated. Pipecat's `MetricsFrame` carries `TTFBMetricsData`, `LLMUsageMetricsData` and `TTSUsageMetricsData`, and `MetricsLogObserver` logs them. The realtime APIs return no STT metrics in LiveKit's list, and their time to first token can be negative, so compare cascades and realtime models on end-to-end time to first audio.

**Scripted call tests.** A call test replays a caller, with timing, against the agent and checks what happened: what the agent said, which tools it called, what was cut off and how long the first audio took. The harness below reuses `voicesim.py`. A check returns pass or fail with a readable detail, and the script exits non-zero on any failure, so it fits a CI job. It also runs the turn detector alone on the "and" pause, with and without the completeness check.

```python
# voicetest.py: scripted call tests for the loop in voicecall.py (run with python3 voicetest.py)
import asyncio, sys
from voicecall import *
from voicesim import *

def frames_for(text, gaps=None):
    out = []
    for w in text.split():
        out += [Frame(True, w)] + [Frame(True)] * 4 + [Frame(False)]
        out += [Frame(False)] * ((gaps or {}).get(w.strip(".,?!").lower(), 0) // FRAME_MS)
    return out + [Frame(False)] * 60

def turns_found(text, gaps, **kw):
    det, found = EndpointDetector(**kw), []
    for f in frames_for(text, gaps):
        if (t := det.feed(f)): found.append(t)
    return found

# --- checks: each returns (ok, detail)
def said(call, text):
    ok = any(k in ("agent", "agent_cut_off") and text in (d or "") for _, k, d in call.log); return ok, f"agent said {text!r}"
def tool_called(call, name, **args):
    ok = (name, args) in call.tool_calls; return ok, f"tool {name}{args} called (calls: {call.tool_calls})"
def first_audio_within(call, turn, ms):
    total = call.tracker.stages(turn)["total"]; return total is not None and total <= ms, f"turn {turn} first audio within {ms} ms (took {total:.0f})"
def cut_off_before(call, text):
    cut = [d for _, k, d in call.log if k == "agent_cut_off"]; return bool(cut) and all(text not in d for d in cut), f"interrupted reply never reached {text!r}"
def user_turns(call, n):
    got = sum(1 for _, k, _ in call.log if k == "user"); return got == n, f"{n} user turns (got {got})"

CALLER = [Say("Hi, what are your opening hours?"), Say("Actually, where is order A-1042?", barge_after_ms=300),
          Say("Thanks, that is all and goodbye.", gap_after={"and": 500})]
GOOD = [[("text", "We are open from nine to five on weekdays. On Saturdays we close at one. We are closed on Sundays and public holidays.")],
        [("text", "Let me check that."), ("tool", "lookup_order", {"order_id": "A-1042"})],
        [("text", "Order A-1042 shipped yesterday and arrives on Friday. Anything else?")], [("text", "You are welcome. Goodbye!")]]
NO_TOOL = [GOOD[0], [("text", "Your order is on its way.")], GOOD[3]]        # a model that skips the lookup

def checks(call):
    return [user_turns(call, 3), first_audio_within(call, 1, 1200), cut_off_before(call, "public holidays"),
            tool_called(call, "lookup_order", order_id="A-1042"), said(call, "arrives on Friday")]

async def main():
    print("turn detection on 'Thanks, that is all and [500 ms pause] goodbye.'")
    print("  fixed 300 ms silence :", turns_found("Thanks, that is all and goodbye.", {"and": 500}, check_complete=False))
    print("  completeness check   :", turns_found("Thanks, that is all and goodbye.", {"and": 500}, check_complete=True))
    failed = 0
    for name, script in (("scripted call", GOOD), ("model skips the tool", NO_TOOL)):
        call = await run_call(CALLER, script)
        print(f"\n{name}")
        for ok, detail in checks(call): print("  PASS" if ok else "  FAIL", detail); failed += not ok
    print("\nfailures:", failed)
    sys.exit(1 if failed else 0)
asyncio.run(main())
```

```text
turn detection on 'Thanks, that is all and [500 ms pause] goodbye.'
  fixed 300 ms silence : ['Thanks, that is all and', 'goodbye.']
  completeness check   : ['Thanks, that is all and goodbye.']

scripted call
  PASS 3 user turns (got 3)
  PASS turn 1 first audio within 1200 ms (took 958)
  PASS interrupted reply never reached 'public holidays'
  PASS tool lookup_order{'order_id': 'A-1042'} called (calls: [('lookup_order', {'order_id': 'A-1042'})])
  PASS agent said 'arrives on Friday'

model skips the tool
  PASS 3 user turns (got 3)
  PASS turn 1 first audio within 1200 ms (took 923)
  PASS interrupted reply never reached 'public holidays'
  FAIL tool lookup_order{'order_id': 'A-1042'} called (calls: [])
  FAIL agent said 'arrives on Friday'

failures: 2
```

The first scenario passes. The second swaps in a model that skips the tool and invents an answer, and two checks fail with a clear message. That is the point of the harness: the model is part of the test, so a changed prompt or model shows up as a red check, not as a complaint from a caller. The timing check uses 1,200 ms against a measured 920 to 960 ms. Timing assertions need that kind of margin on shared machines, or they fail at random.

**The same idea in the frameworks.** LiveKit's unit tests use `pytest` and `pytest-asyncio`: `session.run(user_input="...")` returns a result, and `result.expect.next_event().is_function_call(name=..., arguments=...)`, `.is_function_call_output(...)` and `.is_message(role="assistant").judge(llm, intent=...)` check the events in order. LiveKit also documents simulations that run the agent against simulated users in CI. Pipecat Evals runs your real pipeline from a YAML file (`pipecat eval run capital_question.yaml`). A scripted turn has `user:` and an `expect:` list with `text_contains`, a natural-language `eval:` judged by a model (a local Ollama model by default), a `function_call`, `within_ms` for a latency budget and `send_after` to interrupt the agent mid-response. Those pages were read, not run. The judged checks follow the method in [Evaluation](#eval).

**Test in layers.** Unit-test the turn detector with frames and no audio. Run scripted calls for the paths that must never break: the greeting, each tool, an interruption, an unclear caller, a request for a person. Run simulated callers for breadth, where a model plays the caller toward a goal. Keep a small set of live calls on a test number before each release, because fake components cannot show how a real STT hears "A-1042".

**Recording and consent.** This is not legal advice. The law on recording calls differs by country and state, and a lawyer must decide the rules for your calls. The technical side is a set of controls that the software must make easy to follow. Say a notice at the start of the call, from the agent's own first sentence, before any recording starts. Keep recording as a switch per call that defaults to off and records the decision. Store audio and transcripts with a retention timer, and delete on schedule. Redact card numbers and similar data before logs and traces. LiveKit documents session recording options that control which data (audio, transcript, traces, logs) is collected per session, and its `session.history` holds the transcript. See [Production and deployment](#production) for privacy, retention and cost controls.

**Handoff to a person.** Give the harness rules and not hopes: the caller asks for a person, a tool fails twice, or the request touches something the agent may not do. On a trigger, the agent says what is happening, then transfers with a short summary so the caller does not start again.

[[fig:multimodal_handoff]]

Both frameworks document the two transfer styles. LiveKit lists cold transfer with SIP REFER and warm transfer, where the agent helps, DTMF support, and prebuilt `WarmTransferTask` and `EndCallTool` entries in its agent docs index. Pipecat describes a cold transfer as a SIP REFER that disconnects the room, a warm transfer as a dial-out from a Daily room that keeps the call in the room, and says its WebSocket telephony connections do not support transfers or reconnects.

> **Pitfall:** Dead air and loops are the failures callers remember. Test the silent caller, the caller who repeats themselves and the caller who says only "yes" to every question, and cap the number of retries before a handoff.

> **Tip:** Checked against the official documentation on 2026-12-23: LiveKit (unit tests, observability data hooks, telephony, testing index), Pipecat (metrics, evals, telephony, interruptions) and the Claude documentation for streaming and prompt caching. The scripted call harness ran with `anthropic` 2.14.0 against the scripted server and printed the output above. LiveKit and Pipecat test tooling and the transfer features were read, not run.

::: deeper
**Why scripted calls and not recorded audio.** Replayed audio tests the STT as well, so a vendor update changes your results. Scripted word frames isolate your loop, the model and the tools. Keep audio replay as a separate suite.

**Judging by model.** Natural-language checks ("the agent confirms the order id before acting") need a judge model, and the judge has its own error rate. Keep a few hard checks (tool name and arguments, no tool call before the id is confirmed) next to the soft ones, and review disagreements by hand.

**Say the identifier back.** Speech to text is weakest on codes, names and numbers. Have the agent read an order id back and wait for a yes before it acts, and make that a scripted test.

**Operating.** Watch the call log like a pipeline: calls started, calls completed, handoff rate, tool error rate, and time to first audio at the 50th and 95th percentile. An alert on the 95th percentile finds a slow vendor before callers do. LiveKit's agent server handles dispatch, load balancing and graceful shutdown, so a deploy does not drop live calls; with a hand-written loop that work is yours.

> **Interview:** "How would you test a voice agent before launch?" Describe layers. Unit tests for turn detection with synthetic frames. A scripted call suite with fake audio components and a real or scripted model, asserting what was said, which tools ran with which arguments, that an interruption keeps only the heard words, and that time to first audio stays within the budget. Simulated callers for coverage. A handful of live calls on a test line. Add that recording follows a consent switch set by policy, which legal counsel owns, and that every release runs the same suite.
:::

::: check
?? Why use percentiles for latency instead of the mean?
The mean hides the slow calls that make callers hang up. The 95th percentile shows how bad the worst common case is.

?? What does the second scenario in the harness prove?
That the harness catches a model that skips a tool and invents an answer. Two checks fail with a clear message, so a regression is visible before release.

?? Name two technical controls for recording consent.
A notice spoken before recording starts, and a per-call recording switch that defaults to off, with a retention timer on stored audio and transcripts. Which rules apply is a legal question.
:::

::: resources
- Docs: [LiveKit: unit tests](https://docs.livekit.io/testing/unit-tests) · `session.run`, `result.expect`, judge
- Docs: [LiveKit: observability data hooks](https://docs.livekit.io/testing/observability/data) · metrics classes, usage, session reports
- Docs: [LiveKit: telephony](https://docs.livekit.io/telephony) · SIP trunks, DTMF, cold and warm transfer
- Docs: [Pipecat Evals](https://docs.pipecat.ai/pipecat/evals/overview) · scripted and simulated scenarios
- Docs: [Pipecat: metrics](https://docs.pipecat.ai/pipecat/fundamentals/metrics) · TTFB, usage, `UserBotLatencyObserver`
- Docs: [Pipecat: telephony overview](https://docs.pipecat.ai/pipecat/telephony/overview) · providers, warm and cold transfer
- Blog: [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) · Anthropic, evaluating agent loops
- Video: [5 Voice Agent Failure Modes You'll Hit in Week One - Venky B, Plivo](https://www.youtube.com/watch?v=vblnYHzBgS4) · AI Engineer, voice agent failure modes in the first week
:::

## Vision and documents

Group 1 dealt with sound. This group deals with pages and pictures: scanned invoices, dashboard screenshots, charts in tickets and PDFs that nobody typed into a database. The first topic covers the mechanics of sending an image or PDF to Claude and Gemini, with limits and costs from the documentation, and an extraction pipeline that checks its own work. The second covers the patterns built on top (screenshots, charts and tables, video), cost per image and how to score the output.

### Images, PDFs and documents as inputs

::: plain
Think of a clerk handed a stack of paper invoices and a form. The clerk copies the numbers into the form, checks that the lines add up, and puts anything odd in an "ask the manager" tray. A multimodal model is the clerk's eyes and hands. The rest is yours: define the form (a schema), do the adding-up check, and decide what goes in the tray.
:::

**What goes in.** On the Claude API a picture is an `image` content block and a PDF or text file is a `document` content block. Each takes a `source` of one of three kinds: `base64` (the bytes inside the request), `url` (a link Claude's side fetches) or `file` (a `file_id` from the Files API, uploaded once and reused). Claude's models list text and image input and no audio or video, so video becomes pictures first (see [Multimodal agent patterns](#multimodal)). Put the image or PDF before the question, as both the vision and PDF pages advise.

[[fig:multimodal_inputs]]

**Limits, as read on 2026-12-23.**

| | Images | PDFs |
| --- | --- | --- |
| Formats | JPEG, PNG, GIF (first frame only), WebP | Standard PDF, no password or encryption |
| Count per request | 100 for models with a 200K context window, 600 for the others | 600 pages, or 100 when the context window is under 1M tokens |
| Size | 10 MB per image (base64-encoded), at most 8000 x 8000 px | 128 MB for the whole request on the first-party API |
| Extra rule | Over 20 images, a stricter per-image pixel limit applies: keep each side under 3,000 px or send 20 or fewer | Each page is read as text plus a page image |
| Cost | Visual tokens, formula below | Text, about 1,500 to 3,000 tokens a page, plus up to 1,568 visual tokens a page |

Plain text files (`text/plain`) can go in a `document` block through the Files API; Word and Excel files cannot, so convert them to text or PDF. An admin can switch off images and PDFs by URL (the error is `organization_media_urls_disabled`), and on Amazon Bedrock only base64 is available.

**What an image costs.** Claude splits an image into 28 by 28 pixel patches. The cost is `ceil(width / 28) x ceil(height / 28)` visual tokens, after any shrinking. Claude 4.7 and later models use the high-resolution tier (long edge up to 2,576 px, at most 4,784 tokens), older ones the standard tier (1,568 px, 1,568 tokens). The code implements that rule and reproduces all twelve numbers in the documentation's table. A 1000 x 700 invoice scan costs 900 visual tokens on either tier. The vision page's examples are $1.30 for 1,000 images of 1000 x 1000 px at $1 per million input tokens and $5.18 at $4 per million, which the script reproduces. Those are example rates, not a price list: see [Claude platform](#claudeplatform) and [Building agents with real models](#realmodels) for prices.

```python
# docinputs.py: build Claude image and document content blocks, and estimate image tokens
import base64, math, pathlib
from PIL import Image

MEDIA = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp"}
TIERS = {"standard": (1568, 1568), "high": (2576, 4784)}      # (max long edge px, max visual tokens), vision docs

def b64(path):
    return base64.standard_b64encode(pathlib.Path(path).read_bytes()).decode("ascii")

def image_block(path=None, url=None, file_id=None):
    if path:
        src = {"type": "base64", "media_type": MEDIA[pathlib.Path(path).suffix.lower()], "data": b64(path)}
    elif url:
        src = {"type": "url", "url": url}
    else:
        src = {"type": "file", "file_id": file_id}
    return {"type": "image", "source": src}

def pdf_block(path=None, url=None, file_id=None, citations=False, title=None, context=None):
    if path:
        src = {"type": "base64", "media_type": "application/pdf", "data": b64(path)}
    elif url:
        src = {"type": "url", "url": url}
    else:
        src = {"type": "file", "file_id": file_id}
    block = {"type": "document", "source": src}
    if title: block["title"] = title
    if context: block["context"] = context
    if citations: block["citations"] = {"enabled": True}
    return block

def visual_tokens(w, h, tier="standard"):
    """ceil(w/28) * ceil(h/28), after scaling down to the tier's long-edge and token limits."""
    edge, cap = TIERS[tier]
    cost = lambda a, b: math.ceil(a / 28) * math.ceil(b / 28)
    nw, nh = w, h
    if max(w, h) > edge:
        s = edge / max(w, h); nw, nh = int(w * s), int(h * s)
    while cost(nw, nh) > cap:              # keep the aspect ratio, shrink one pixel of width at a time
        nw -= 1; nh = int(h * nw / w)
    return (nw, nh), cost(nw, nh)

if __name__ == "__main__":
    # reproduce the table on the vision page (docs read 2026-12-23)
    docs = {  # size: (standard tokens, high tokens)
        (200, 200): (64, 64), (1000, 1000): (1296, 1296), (1092, 1092): (1521, 1521),
        (1920, 1080): (1560, 2691), (2000, 1500): (1564, 3888), (3840, 2160): (1560, 4784)}
    ok = True
    for (w, h), (ds, dh) in docs.items():
        (sw, sh), ts = visual_tokens(w, h, "standard"); (hw, hh), th = visual_tokens(w, h, "high")
        ok &= (ts, th) == (ds, dh)
        print(f"{w}x{h}: standard {sw}x{sh} -> {ts} (docs {ds}) | high {hw}x{hh} -> {th} (docs {dh})")
    print("matches the documented table:", ok)
    for p in sorted(pathlib.Path("samples").glob("invoice_?.png"))[:1]:
        w, h = Image.open(p).size
        print(p.name, w, "x", h, "->", visual_tokens(w, h, "standard")[1], "visual tokens, base64 chars:", len(b64(p)))
    print("1,000 images of 1000x1000 at $4 per million input tokens (the vision page's Opus 5.6 example rate): $%.2f" % (1000 * 1296 * 4 / 1e6))
```

```text
200x200: standard 200x200 -> 64 (docs 64) | high 200x200 -> 64 (docs 64)
1000x1000: standard 1000x1000 -> 1296 (docs 1296) | high 1000x1000 -> 1296 (docs 1296)
1092x1092: standard 1092x1092 -> 1521 (docs 1521) | high 1092x1092 -> 1521 (docs 1521)
1920x1080: standard 1456x819 -> 1560 (docs 1560) | high 1920x1080 -> 2691 (docs 2691)
2000x1500: standard 1270x952 -> 1564 (docs 1564) | high 2000x1500 -> 3888 (docs 3888)
3840x2160: standard 1456x819 -> 1560 (docs 1560) | high 2576x1449 -> 4784 (docs 4784)
matches the documented table: True
invoice_1.png 1000 x 700 -> 900 visual tokens, base64 chars: 35280
1,000 images of 1000x1000 at $4 per million input tokens (the vision page's Opus 5.6 example rate): $5.18
```

**The same picture in every framework.** Sending one image with a question is an ordinary model call, and each framework has its own way to attach the bytes. Every tab below sends the 400 by 200 test invoice `invoice.png` with the same question to `claude-sonnet-5-6`; the checks that follow in this topic stay with the Claude API.

::: tabs
@@ Claude SDK
The block shape from the helper above, written out. The image goes before the question, the order the vision page recommends.

```python
import base64, pathlib
import anthropic

data = base64.standard_b64encode(pathlib.Path("invoice.png").read_bytes()).decode()
client = anthropic.Anthropic()                  # reads ANTHROPIC_API_KEY
resp = client.messages.create(
    model="claude-sonnet-5-6", max_tokens=512,
    messages=[{"role": "user", "content": [
        {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": data}},
        {"type": "text", "text": "What is the total on this invoice?"}]}])
print(resp.content[0].text)
# The invoice total is 1,240.00 EUR.
```
@@ Claude Agent SDK
`query()` takes a plain string, so an image goes in through `ClaudeSDKClient` and an async generator that yields user message dicts. `tools=[]` keeps the built-in file tools off.

```python
import asyncio, base64, pathlib
from claude_agent_sdk import (AssistantMessage, ClaudeAgentOptions, ClaudeSDKClient,
                              ResultMessage, TextBlock)

async def image_message():
    data = base64.b64encode(pathlib.Path("invoice.png").read_bytes()).decode()
    yield {"type": "user", "message": {"role": "user", "content": [
        {"type": "text", "text": "What is the total on this invoice?"},
        {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": data}}]}}

async def main():
    options = ClaudeAgentOptions(model="claude-sonnet-5-6", tools=[])
    async with ClaudeSDKClient(options=options) as client:
        await client.query(image_message())
        async for message in client.receive_response():
            if isinstance(message, AssistantMessage):
                for block in message.content:
                    if isinstance(block, TextBlock):
                        print(block.text)
            elif isinstance(message, ResultMessage):
                print("result:", message.subtype)

asyncio.run(main())
# The invoice total is 1,240.00 EUR.
```
@@ LangGraph
LangChain's standard content block for a picture is `{"type": "image", "base64": ..., "mime_type": ...}`; `ChatAnthropic` turns it into an Anthropic `image` block. The same message can go to `create_agent`.

```python
import base64, pathlib
from langchain_anthropic import ChatAnthropic
from langchain_core.messages import HumanMessage

data = base64.standard_b64encode(pathlib.Path("invoice.png").read_bytes()).decode()
model = ChatAnthropic(model="claude-sonnet-5-6")
reply = model.invoke([HumanMessage(content=[
    {"type": "text", "text": "What is the total on this invoice?"},
    {"type": "image", "base64": data, "mime_type": "image/png"}])])
print(reply.text)
# The invoice total is 1,240.00 EUR.
```
@@ Google ADK
An ADK message is a `types.Content` of parts, and `Part.from_bytes` carries the picture. LiteLLM converts it for Claude.

```python
import asyncio, pathlib
from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
from google.adk.runners import InMemoryRunner
from google.genai import types

agent = Agent(name="reader", model=LiteLlm(model="anthropic/claude-sonnet-5-6"),
              instruction="Answer questions about the document you are shown.")

async def main():
    runner = InMemoryRunner(agent=agent, app_name="docs")
    session = await runner.session_service.create_session(app_name="docs", user_id="u1")
    msg = types.Content(role="user", parts=[
        types.Part(text="What is the total on this invoice?"),
        types.Part.from_bytes(data=pathlib.Path("invoice.png").read_bytes(), mime_type="image/png")])
    async for event in runner.run_async(user_id="u1", session_id=session.id, new_message=msg):
        if event.is_final_response():
            print(event.content.parts[0].text)

asyncio.run(main())
# The invoice total is 1,240.00 EUR.
```
@@ OpenAI Agents SDK
The run input is a list of messages in the OpenAI Responses shape, with an `input_image` part holding a data URL. `LitellmModel` converts it for Claude.

```python
import asyncio, base64, pathlib
from agents import Agent, Runner, set_tracing_disabled
from agents.extensions.models.litellm_model import LitellmModel

set_tracing_disabled(True)
data = base64.standard_b64encode(pathlib.Path("invoice.png").read_bytes()).decode()
agent = Agent(name="Reader", instructions="Answer questions about the document you are shown.",
              model=LitellmModel(model="anthropic/claude-sonnet-5-6"))

async def main():
    result = await Runner.run(agent, [{"role": "user", "content": [
        {"type": "input_text", "text": "What is the total on this invoice?"},
        {"type": "input_image", "image_url": f"data:image/png;base64,{data}"}]}])
    print(result.final_output)

asyncio.run(main())
# The invoice total is 1,240.00 EUR.
```
@@ CrewAI
Files go on the task as `input_files`, and the placeholder in the description names the key. This needs `pip install "crewai[anthropic,file-processing]"`, which adds the `crewai_files` package.

```python
from crewai import Agent, Crew, LLM, Task
from crewai_files import ImageFile

reader = Agent(
    role="Document reader",
    goal="Answer questions about the document you are shown.",
    backstory="You read scanned documents and report only what is on them.",
    llm=LLM(model="anthropic/claude-sonnet-5-6"),          # reads ANTHROPIC_API_KEY
)
task = Task(
    description="What is the total on this invoice? The invoice is {invoice}",
    expected_output="One sentence with the total.",
    agent=reader,
    input_files={"invoice": ImageFile(source="invoice.png")},
)
print(Crew(agents=[reader], tasks=[task]).kickoff().raw)
# The invoice total is 1,240.00 EUR.
```
@@ PydanticAI
A prompt can be a list: text plus `BinaryContent`. `ImageUrl` sends a link instead.

```python
import pathlib
from pydantic_ai import Agent, BinaryContent

agent = Agent("anthropic:claude-sonnet-5-6", instructions="Answer questions about the document you are shown.")
result = agent.run_sync([
    "What is the total on this invoice?",
    BinaryContent(data=pathlib.Path("invoice.png").read_bytes(), media_type="image/png")])
print(result.output)
# The invoice total is 1,240.00 EUR.
```
@@ Microsoft Agent Framework
A `Message` holds a list of `Content` items, and `Content.from_data` carries the bytes with their media type.

```python
import asyncio, pathlib
from agent_framework import Agent, Content, Message
from agent_framework.anthropic import AnthropicClient

agent = Agent(client=AnthropicClient(model="claude-sonnet-5-6"), name="reader",
              instructions="Answer questions about the document you are shown.")

async def main():
    message = Message(role="user", contents=[
        Content.from_text("What is the total on this invoice?"),
        Content.from_data(data=pathlib.Path("invoice.png").read_bytes(), media_type="image/png")])
    print((await agent.run(message)).text)

asyncio.run(main())
# The invoice total is 1,240.00 EUR.
```
:::

> **Tip:** How the framework tabs were checked. All eight tabs ran against the scripted local Messages API server from [Same task, every framework](#rosetta) (no key, no paid call), and the server's request log showed one base64 PNG `image` block in the user message each time. The reply is scripted, so the printed line proves the bytes arrived and the answer was parsed, not that Claude read the invoice. Checked against the official documentation on 2026-12-29: the Agent SDK "Send messages to a running agent" page and the CrewAI "Files" page; the other tabs were confirmed by running them. Python 3.12.13 with `anthropic` 2.25.0, `claude-agent-sdk` 0.2.205, `langchain` 1.7.1, `langchain-anthropic` 1.9.3, `google-adk` 2.17.1, `litellm` 1.115.1, `openai-agents` 0.30.0, `pydantic-ai` 2.85.0 and `agent-framework-core` 1.29.0; CrewAI 1.15.56 ran in its own environment. Tabs run with the real API need `ANTHROPIC_API_KEY`.

**Extraction with a schema.** Structured outputs send a JSON schema in `output_config.format` and return JSON in the text block (see [Structured outputs](#claudeplatform)). Parse only when `stop_reason` is `end_turn`, because a refusal or `max_tokens` can leave text that does not match. Then run your own rules: a schema checks shape, not truth. A failure goes back to Claude once with the exact problems, and a second failure goes to a person.

[[fig:multimodal_extract]]

First the test data: five invoices drawn with Pillow with their known answers, a scanned PDF (no text layer) and a two-page text PDF.

```python
# make_samples.py: generate five invoice images, a scanned (image-only) PDF and a text PDF, plus the known answers
import json, pathlib
from PIL import Image, ImageDraw, ImageFont
import pymupdf

OUT = pathlib.Path("samples"); OUT.mkdir(exist_ok=True)

INVOICES = [
    {"vendor": "Northwind Traders", "invoice_number": "INV-1001", "date": "2026-03-14", "currency": "EUR",
     "line_items": [{"description": "Widget A", "quantity": 4, "unit_price": 12.50, "amount": 50.00},
                    {"description": "Widget B", "quantity": 2, "unit_price": 30.00, "amount": 60.00}], "total": 110.00},
    {"vendor": "Contoso Supplies", "invoice_number": "C-20418", "date": "2026-04-02", "currency": "USD",
     "line_items": [{"description": "Paper ream", "quantity": 10, "unit_price": 4.80, "amount": 48.00},
                    {"description": "Toner", "quantity": 1, "unit_price": 89.99, "amount": 89.99},
                    {"description": "Stapler", "quantity": 3, "unit_price": 7.25, "amount": 21.75}], "total": 159.74},
    {"vendor": "Fabrikam GmbH", "invoice_number": "FB/2026/77", "date": "2026-05-19", "currency": "EUR",
     "line_items": [{"description": "Consulting day", "quantity": 3, "unit_price": 640.00, "amount": 1920.00}], "total": 1920.00},
    {"vendor": "Adventure Works", "invoice_number": "AW-5503", "date": "2026-06-30", "currency": "GBP",
     "line_items": [{"description": "Helmet", "quantity": 5, "unit_price": 36.40, "amount": 182.00},
                    {"description": "Gloves", "quantity": 5, "unit_price": 12.10, "amount": 60.50}], "total": 242.50},
    {"vendor": "Tailspin Toys", "invoice_number": "TT-9", "date": "2026-07-08", "currency": "USD",
     "line_items": [{"description": "Kite", "quantity": 12, "unit_price": 8.00, "amount": 96.00},
                    {"description": "String", "quantity": 12, "unit_price": 1.50, "amount": 18.00},
                    {"description": "Box", "quantity": 1, "unit_price": 5.00, "amount": 5.00},
                    {"description": "Shipping", "quantity": 1, "unit_price": 14.00, "amount": 14.00}], "total": 133.00},
]

def render(inv, size=(1000, 700)):
    img = Image.new("RGB", size, "white"); d = ImageDraw.Draw(img)
    big, mid, sm = (ImageFont.load_default(size=s) for s in (34, 22, 18))
    d.text((40, 30), inv["vendor"], font=big, fill="black")
    d.text((40, 90), f"Invoice {inv['invoice_number']}", font=mid, fill="black")
    d.text((40, 125), f"Date: {inv['date']}    Currency: {inv['currency']}", font=mid, fill="black")
    y = 190
    for x, h in ((40, "Description"), (500, "Qty"), (600, "Unit price"), (800, "Amount")):
        d.text((x, y), h, font=sm, fill="black")
    d.line((40, y + 28, 960, y + 28), fill="black", width=2)
    y += 44
    for li in inv["line_items"]:
        d.text((40, y), li["description"], font=mid, fill="black")
        d.text((500, y), str(li["quantity"]), font=mid, fill="black")
        d.text((600, y), f"{li['unit_price']:.2f}", font=mid, fill="black")
        d.text((800, y), f"{li['amount']:.2f}", font=mid, fill="black")
        y += 38
    d.line((40, y + 6, 960, y + 6), fill="black", width=2)
    d.text((600, y + 20), "TOTAL", font=mid, fill="black")
    d.text((800, y + 20), f"{inv['total']:.2f}", font=mid, fill="black")
    return img

for i, inv in enumerate(INVOICES, 1):
    render(inv).save(OUT / f"invoice_{i}.png")
json.dump(INVOICES, open(OUT / "truth.json", "w"), indent=1)

# scanned PDF: the page is only a picture, there is no text layer
render(INVOICES[0]).save(OUT / "invoice_1_scan.pdf", "PDF", resolution=100)

# text PDF: two pages with a real text layer (so text can be cited)
doc = pymupdf.open()
p1 = doc.new_page(); inv = INVOICES[0]
p1.insert_text((50, 60), f"{inv['vendor']}", fontsize=18)
p1.insert_text((50, 90), f"Invoice {inv['invoice_number']}. Date: {inv['date']}. Currency: {inv['currency']}.", fontsize=11)
y = 130
for li in inv["line_items"]:
    p1.insert_text((50, y), f"{li['description']}: {li['quantity']} x {li['unit_price']:.2f} = {li['amount']:.2f}.", fontsize=11); y += 20
p1.insert_text((50, y + 10), f"Total: {inv['total']:.2f}.", fontsize=12)
p2 = doc.new_page()
p2.insert_text((50, 60), "Payment terms", fontsize=16)
p2.insert_text((50, 90), "Payment is due within 30 days of the invoice date. Late payment adds 1.5 percent a month.", fontsize=11)
doc.save(OUT / "invoice_1_text.pdf")

for p in sorted(OUT.iterdir()):
    print(f"{p.name:22} {p.stat().st_size:>7} bytes")
d = pymupdf.open(OUT / "invoice_1_scan.pdf"); print("scan pdf: pages", d.page_count, "| text chars", len(d[0].get_text()))
d = pymupdf.open(OUT / "invoice_1_text.pdf"); print("text pdf: pages", d.page_count, "| text chars", sum(len(pg.get_text()) for pg in d))
```

```text
invoice_1.png            26458 bytes
invoice_1_scan.pdf       32462 bytes
invoice_1_text.pdf        2160 bytes
invoice_2.png            28445 bytes
invoice_3.png            24816 bytes
invoice_4.png            28371 bytes
invoice_5.png            28485 bytes
truth.json                2011 bytes
scan pdf: pages 1 | text chars 0
text pdf: pages 2 | text chars 246
```

In the pipeline only the model is scripted: a fake transport (`httpx2.MockTransport`, because `anthropic` 2.14 uses `httpx2`) returns prepared replies with mistakes on purpose. Request building, parsing, validation and retry ran for real.

```python
# extract.py: invoice extraction against a scripted Claude transport (no network, no key)
import json, re, copy
import anthropic, httpx2 as httpx, pymupdf
from anthropic import transform_schema
from pydantic import BaseModel, ValidationError
from docinputs import image_block, pdf_block, visual_tokens
from PIL import Image

MODEL = "claude-sonnet-5-6"          # pick by measuring on your own invoices (see the evaluation in the next topic)

class Line(BaseModel):
    description: str
    quantity: float
    unit_price: float
    amount: float

class Invoice(BaseModel):
    vendor: str
    invoice_number: str
    date: str
    currency: str
    line_items: list[Line]
    total: float

SCHEMA = transform_schema(Invoice)   # the SDK helper that makes a Pydantic schema acceptable to structured outputs
PROMPT = ("Extract the invoice. Dates as YYYY-MM-DD, currency as a three-letter code, numbers without "
          "thousands separators. Copy values exactly as printed; do not compute any value.")

def check_business_rules(inv):
    errs = []
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", inv.date): errs.append(f"date {inv.date!r} is not YYYY-MM-DD")
    if not re.fullmatch(r"[A-Z]{3}", inv.currency): errs.append(f"currency {inv.currency!r} is not a three-letter code")
    for i, li in enumerate(inv.line_items):
        if abs(li.quantity * li.unit_price - li.amount) > 0.01:
            errs.append(f"line {i+1} ({li.description}): quantity x unit_price = {li.quantity*li.unit_price:.2f}, printed amount {li.amount:.2f}")
    s = sum(li.amount for li in inv.line_items)
    if abs(s - inv.total) > 0.01: errs.append(f"line amounts add up to {s:.2f}, total is {inv.total:.2f}")
    return errs

def build_request(content_blocks, extra=None):
    body = {"model": MODEL, "max_tokens": 1024,
            "messages": [{"role": "user", "content": content_blocks + [{"type": "text", "text": PROMPT}]}],
            "output_config": {"format": {"type": "json_schema", "schema": SCHEMA}}}
    body.update(extra or {})
    return body

def extract(client, image_path):
    """Return (invoice or None, log). Up to 2 attempts; the second one gets the exact problems."""
    w, h = Image.open(image_path).size
    messages = [{"role": "user", "content": [image_block(path=image_path), {"type": "text", "text": PROMPT}]}]
    last = None
    log = [f"{image_path.name}: image {w}x{h}, about {visual_tokens(w, h)[1]} visual tokens"]
    for attempt in (1, 2):
        r = client.messages.create(model=MODEL, max_tokens=1024, messages=messages,
                                   output_config={"format": {"type": "json_schema", "schema": SCHEMA}})
        if r.stop_reason != "end_turn":                    # refusal or max_tokens: the text may not match the schema
            log.append(f"  attempt {attempt}: stop_reason={r.stop_reason}, not parsed"); continue
        text = next(b.text for b in r.content if b.type == "text")
        try:
            inv = Invoice.model_validate_json(text)
        except ValidationError as e:
            problems = [f"{'.'.join(map(str, x['loc']))}: {x['msg']}" for x in e.errors()]
            log.append(f"  attempt {attempt}: schema failure {problems}")
        else:
            problems = check_business_rules(inv)
            log.append(f"  attempt {attempt}: " + ("ok" if not problems else f"rule failures {problems}"))
            if not problems: return inv, log
            last = inv
        messages += [{"role": "assistant", "content": text},
                     {"role": "user", "content": "These checks failed: " + "; ".join(problems) +
                      ". Look at the image again and return the corrected invoice."}]
    log.append("  -> needs human review")
    return last, log

# ---------------- scripted Claude: replies come from a queue, requests are recorded ----------------
class Scripted:
    def __init__(self, replies):
        self.replies, self.requests = list(replies), []
        self.client = anthropic.Anthropic(api_key="sk-ant-dummy", max_retries=0,
                                          http_client=httpx.Client(transport=httpx.MockTransport(self.handle)))
    def handle(self, request):
        ctype = request.headers.get("content-type", "")
        body = json.loads(request.content) if request.content and ctype.startswith("application/json") else {}
        self.requests.append((request.method, request.url.path, dict(request.headers), body))
        if request.url.path == "/v1/files":
            return httpx.Response(200, json={"id": "file_01ScriptedPdf", "type": "file", "filename": "invoice_1_text.pdf",
                "mime_type": "application/pdf", "size_bytes": 2160, "created_at": "2026-12-23T00:00:00Z", "downloadable": False})
        if request.url.path == "/v1/messages/batches":
            return httpx.Response(200, json={"id": "msgbatch_01Scripted", "type": "message_batch", "processing_status": "in_progress",
                "request_counts": {"processing": len(body["requests"]), "succeeded": 0, "errored": 0, "canceled": 0, "expired": 0},
                "created_at": "2026-12-23T00:00:00Z", "expires_at": "2026-12-24T00:00:00Z", "ended_at": None,
                "cancel_initiated_at": None, "results_url": None, "archived_at": None})
        content = self.replies.pop(0)
        content = content if isinstance(content, list) else [{"type": "text", "text": json.dumps(content) if not isinstance(content, str) else content}]
        return httpx.Response(200, json={"id": f"msg_{len(self.requests):02d}", "type": "message", "role": "assistant", "model": MODEL,
            "content": content, "stop_reason": "end_turn", "stop_sequence": None,
            "usage": {"input_tokens": 1000, "output_tokens": 150}})

def truth_variant(i, **changes):
    inv = copy.deepcopy(json.load(open("samples/truth.json"))[i]); inv.update(changes); return inv

if __name__ == "__main__":
    import pathlib
    truth = json.load(open("samples/truth.json"))
    bad_amount = copy.deepcopy(truth[4]); bad_amount["line_items"][3]["amount"] = 11.0
    still_wrong = copy.deepcopy(bad_amount); still_wrong["total"] = 130.0
    missing = copy.deepcopy(truth[2]); del missing["currency"]
    swapped = copy.deepcopy(truth[1]); swapped["total"] = 159.47
    replies = [truth[0],                       # invoice 1: right first time
               swapped, truth[1],              # invoice 2: total digits swapped, rule check catches it, retry fixes
               json.dumps(missing), truth[2],  # invoice 3: missing field, schema failure, retry fixes
               truth[3],                       # invoice 4: right first time
               bad_amount, still_wrong]        # invoice 5: wrong, wrong again (passes the arithmetic checks, still wrong)
    s = Scripted(replies); results = {}
    for n in range(1, 6):
        inv, log = extract(s.client, pathlib.Path(f"samples/invoice_{n}.png"))
        print("\n".join(log)); results[n] = inv.model_dump() if inv else None
    json.dump(results, open("predictions.json", "w"), indent=1)
    print("model calls:", len(s.requests), "| temperature sent:", any("temperature" in r[3] for r in s.requests))
    first = s.requests[0][3]
    print("first request keys:", sorted(first), "| content types:", [b["type"] for b in first["messages"][0]["content"]])
    print("source type:", first["messages"][0]["content"][0]["source"]["type"], "| output_config.format.type:", first["output_config"]["format"]["type"])
    print("schema additionalProperties on root:", first["output_config"]["format"]["schema"].get("additionalProperties"))
```

```text
invoice_1.png: image 1000x700, about 900 visual tokens
  attempt 1: ok
invoice_2.png: image 1000x700, about 900 visual tokens
  attempt 1: rule failures ['line amounts add up to 159.74, total is 159.47']
  attempt 2: ok
invoice_3.png: image 1000x700, about 900 visual tokens
  attempt 1: schema failure ['currency: Field required']
  attempt 2: ok
invoice_4.png: image 1000x700, about 900 visual tokens
  attempt 1: ok
invoice_5.png: image 1000x700, about 900 visual tokens
  attempt 1: rule failures ['line 4 (Shipping): quantity x unit_price = 14.00, printed amount 11.00', 'line amounts add up to 130.00, total is 133.00']
  attempt 2: rule failures ['line 4 (Shipping): quantity x unit_price = 14.00, printed amount 11.00']
  -> needs human review
model calls: 8 | temperature sent: False
first request keys: ['max_tokens', 'messages', 'model', 'output_config'] | content types: ['image', 'text']
source type: base64 | output_config.format.type: json_schema
schema additionalProperties on root: False
```

The sum check caught the swapped digits on invoice 2, the schema check caught the missing field on invoice 3, and invoice 5 stayed wrong after the retry and went to review. No `temperature` was sent. The replies were written by hand, so the output shows the pipeline, not how accurate any Claude model is on invoices.

**Citations, and what they cannot do.** Citations return the passage behind each claim. Set `citations: {"enabled": true}` on the `document` block. For a PDF the citation is a `page_location` with `start_page_number` (1-indexed) and `end_page_number` (exclusive end), plus `cited_text`, which does not count toward output tokens. Three limits matter. Citations cannot be combined with structured outputs (a 400). Claude cannot cite images, so a scan with no text layer has no citations. And a prompt that asks for only JSON can lose them. The documented workaround is one `field: value` line per field, which your code parses. So a text PDF gets citations, and a scan gets structured output plus rule checks and review.

The script uploads a PDF to the Files API (generally available: `client.files`, no beta header), references it by id, asks for four fields with citations and checks every `cited_text` against the PDF's real text with PyMuPDF. The last quote was invented on purpose.

```python
# docs_flow.py: Files API upload, a PDF with citations, and a batch of extraction requests (scripted transport)
import json, pathlib, pymupdf
from extract import Scripted, build_request, MODEL
from docinputs import image_block, pdf_block, b64

PDF = pathlib.Path("samples/invoice_1_text.pdf")
s = Scripted([]); c = s.client

# 1. Files API: upload once, refer by id. GA, so client.files and no beta header.
f = c.files.upload(file=(PDF.name, PDF.read_bytes(), "application/pdf"))
upload = s.requests[-1]
print("upload:", upload[0], upload[1], "| id:", f.id, "| anthropic-beta header sent:", "anthropic-beta" in upload[2])
by_id = pdf_block(file_id=f.id, citations=True, title="Invoice INV-1001")
print("block by id:", json.dumps(by_id), "| bytes:", len(json.dumps(by_id)), "vs base64 block:", len(json.dumps(pdf_block(path=PDF, citations=True))))

# 2. Citations: one "field: value" line per field, as the citations page recommends (JSON-only prompts can lose citations)
PROMPT = ("Extract these fields from the document: invoice_number, total, payment_due_days, late_fee. "
          'Answer with one line per field in the form "field: value", and cite the document for each line. '
          "After the colon, write only the value, with no explanation or quotation.")
def cite(text, quote, p0, p1):
    return {"type": "text", "text": text, "citations": [{"type": "page_location", "cited_text": quote, "document_index": 0,
            "document_title": "Invoice INV-1001", "start_page_number": p0, "end_page_number": p1}]}
reply = [{"type": "text", "text": "invoice_number: "}, cite("INV-1001", "Invoice INV-1001. ", 1, 2),
         {"type": "text", "text": "\ntotal: "}, cite("110.00", "Total: 110.00.", 1, 2),
         {"type": "text", "text": "\npayment_due_days: "}, cite("30", "Payment is due within 30 days of the invoice date.", 2, 3),
         {"type": "text", "text": "\nlate_fee: "}, cite("2 percent a month", "Late payment adds 2 percent a month.", 2, 3)]   # a quote that is NOT in the PDF
s.replies.append(reply)
r = c.messages.create(model=MODEL, max_tokens=512, messages=[{"role": "user", "content": [by_id, {"type": "text", "text": PROMPT}]}])
sent = s.requests[-1][3]["messages"][0]["content"][0]
print("citations enabled in request:", sent["citations"], "| output_config in request:", "output_config" in s.requests[-1][3])

def parse_lines(message, fields):
    """The four parsing steps from the citations page: build lines, attach citations, split at the first colon, check."""
    lines, cites = [""], [[]]
    for b in message.content:
        if b.type != "text": continue
        parts = b.text.split("\n")
        for k, part in enumerate(parts):
            if k > 0: lines.append(""); cites.append([])
            lines[-1] += part
            if b.citations and part: cites[-1] += list(b.citations)
    out = {}
    for line, cs in zip(lines, cites):
        if ":" not in line: continue
        name, value = (x.strip() for x in line.split(":", 1))
        if name in fields: out[name] = (value, cs)
    return out

doc = pymupdf.open(PDF)
def quote_on_page(cit):
    page = doc[cit.start_page_number - 1].get_text()          # page numbers are 1-indexed, end is exclusive
    return " ".join(cit.cited_text.split()) in " ".join(page.split())

fields = ["invoice_number", "total", "payment_due_days", "late_fee"]
for name, (value, cs) in parse_lines(r, fields).items():
    status = "no citation" if not cs else ("quote found on page %d" % cs[0].start_page_number if quote_on_page(cs[0]) else "QUOTE NOT FOUND, flag for review")
    print(f"{name:17} {value:20} {status}")

# 3. Batch: one request per invoice image, custom_id joins results back to the source
reqs = [{"custom_id": f"invoice|{n}", "params": build_request([image_block(path=f"samples/invoice_{n}.png")])} for n in range(1, 6)]
b = c.messages.batches.create(requests=reqs)
sent = s.requests[-1][3]
print("batch:", b.id, b.processing_status, "| requests:", len(sent["requests"]), "| ids:", [r["custom_id"] for r in sent["requests"]])
print("each params keys:", sorted(sent["requests"][0]["params"]), "| body bytes:", len(json.dumps(sent)))
```

```text
upload: POST /v1/files | id: file_01ScriptedPdf | anthropic-beta header sent: False
block by id: {"type": "document", "source": {"type": "file", "file_id": "file_01ScriptedPdf"}, "title": "Invoice INV-1001", "citations": {"enabled": true}} | bytes: 142 vs base64 block: 3007
citations enabled in request: {'enabled': True} | output_config in request: False
invoice_number    INV-1001             quote found on page 1
total             110.00               quote found on page 1
payment_due_days  30                   quote found on page 2
late_fee          2 percent a month    QUOTE NOT FOUND, flag for review
batch: msgbatch_01Scripted in_progress | requests: 5 | ids: ['invoice|1', 'invoice|2', 'invoice|3', 'invoice|4', 'invoice|5']
each params keys: ['max_tokens', 'messages', 'model', 'output_config'] | body bytes: 189093
```

The block by file id is 142 bytes against 3,007 for base64 of a 2 KB PDF, and the gap grows with the file. The batch step builds one request per invoice with a `custom_id` such as `invoice|3`. A batch costs half the standard price and most finish within an hour (see [Batch, Files and the usage and cost APIs](#claudeplatform)), so it suits a backfill, not a person waiting. Try one request on the normal endpoint first: a batch reports validation errors only when it ends.

**Gemini.** Gemini takes images, PDFs and video. Images: PNG, JPEG, WebP, HEIC and HEIF, up to 3,600 per request, with inline data sharing a 20 MB request limit and the Files API for more. An image of 384 px or less per side costs 258 tokens, and larger ones are cut into 768 x 768 tiles of 258 tokens each. PDFs: up to 1,000 pages and 50 MB, about 280, 560 or 1,120 tokens a page for Gemini 3 and 4 models at `low`, `medium` (default) and `high` media resolution; Files API files are kept 48 hours. The pricing page lists `gemini-3.6-flash` and `gemini-3.5-flash-lite` as free of charge on the free tier without a breakdown by input type, so test one image call first. That is the free route: the same pipeline with the model call swapped, as in [Building agents with real models](#realmodels).

```python
# gemini_inputs.py: Gemini image, PDF and video input (docs-checked; the HTTP layer is replaced, no request leaves the machine)
import base64, json, pathlib
from google import genai
from google.genai import types

captured = []
import httpx
def handler(request):
    captured.append((request.method, request.url.path, json.loads(request.content) if request.content else None))
    return httpx.Response(200, json={"candidates": [{"content": {"role": "model", "parts": [{"text": "ok"}]}}]})
client = genai.Client(api_key="dummy-not-a-key", http_options=types.HttpOptions(httpx_client=httpx.Client(transport=httpx.MockTransport(handler))))

MODEL = "gemini-3.6-flash"                              # the free-tier model used across this course (config.toml)
img = pathlib.Path("samples/invoice_2.png").read_bytes()
pdf = pathlib.Path("samples/invoice_1_scan.pdf").read_bytes()

# 1. generate_content with inline bytes: the call the practice folder's common/llm.py already uses
r = client.models.generate_content(model=MODEL, contents=[
    types.Part.from_bytes(data=img, mime_type="image/png"),
    "Extract the invoice as JSON."],
    config=types.GenerateContentConfig(response_mime_type="application/json"))
m, path, body = captured[-1]
print(m, path)
print("parts:", [list(p) for p in body["contents"][0]["parts"]], "| mime:", body["contents"][0]["parts"][0]["inlineData"]["mime_type"])
print("config:", body["generationConfig"])

# 2. a PDF the same way (inline up to the request limit, otherwise the Files API)
client.models.generate_content(model=MODEL, contents=[types.Part.from_bytes(data=pdf, mime_type="application/pdf"), "Summarise this document."])
print("pdf mime:", captured[-1][2]["contents"][0]["parts"][0]["inlineData"]["mime_type"])

# 3. video through the Files API (needs a real file and a wait for ACTIVE, so only the shape is shown)
print("""
myfile = client.files.upload(file="sample.mp4")
while not myfile.state or myfile.state.name != "ACTIVE":
    time.sleep(5); myfile = client.files.get(name=myfile.name)
r = client.models.generate_content(model=MODEL, contents=[myfile, "List the screens shown, with timestamps."])
""")
print("types present:", hasattr(types, "VideoMetadata"), [f for f in types.VideoMetadata.model_fields])
vm = types.VideoMetadata(start_offset="10s", end_offset="20s", fps=0.5)
print("clip + fps:", vm.model_dump(exclude_none=True))
```

```text
POST /v1/models/gemini-3.6-flash:generateContent
parts: [['inlineData'], ['text']] | mime: image/png
config: {'responseMimeType': 'application/json'}
pdf mime: application/pdf

myfile = client.files.upload(file="sample.mp4")
while not myfile.state or myfile.state.name != "ACTIVE":
    time.sleep(5); myfile = client.files.get(name=myfile.name)
r = client.models.generate_content(model=MODEL, contents=[myfile, "List the screens shown, with timestamps."])

types present: True ['end_offset', 'fps', 'start_offset', 'content_layers']
clip + fps: {'end_offset': '20s', 'fps': 0.5, 'start_offset': '10s'}
```

The Gemini pages now show another Python call, `client.interactions.create(model=..., input=[{"type": "document", "data": <base64>, "mime_type": "application/pdf"}, {"type": "text", "text": "..."}])`, and the installed `google-genai` has `client.interactions`. That form was only read, not run. The script uses `generate_content` with `types.Part.from_bytes`, the call the practice folder already uses, and captured the request the SDK built with the network replaced. No Gemini request was sent.

> **Pitfall:** A scan is a picture even when the file ends in `.pdf`. Check for a text layer first (0 characters for the sample scan, 246 for the text PDF). With none, citations are off and every number needs a rule check.

> **Tip:** Checked against the official documentation on 2026-12-23: the Claude vision, PDF, citations, structured outputs and Files API pages and the Gemini image, document, video and pricing pages. The Python ran with `anthropic` 2.14.0, Pillow 13.0.0, PyMuPDF 2.2 and Pydantic 2.14.4 against a scripted transport, and `google-genai` 3.6.1 with its HTTP layer replaced. No paid or live call and no key was used.

::: deeper
**Big files.** The 600-page ceiling is on the whole request, and dense pages can fill the context window first. The PDF page advises splitting large PDFs and using the viewer's page numbers in prompts. Cache a document you query repeatedly with `cache_control` on its block (see [prompt caching](#claudeplatform)). Files API files belong to a workspace, so keep tenants apart (see [Batch, Files and the usage and cost APIs](#claudeplatform)).

> **Interview:** "How would you extract a table from 50,000 scanned invoices?" Define a schema and rules, and write known answers for a few hundred invoices. Send each page with structured output, validate with rules, retry once with the errors, and route the rest to people. Run the bulk through the Batches API at half price after one normal request works, and cite sources only for text PDFs. Measure with field-level scores against the known answers, a hand-checked sample of passes, and a re-run whenever the model or prompt changes.
:::

::: check
?? Why can an extraction request not use both citations and structured outputs?
Citations interleave with text, which conflicts with a strict schema, so the API returns a 400. Use one line per field for citations, or a schema plus rule checks for scans.

?? A 1920 x 1080 screenshot costs 1,560 visual tokens on one tier and 2,691 on the other. Which is which, and why?
Standard: 1,560, after shrinking to 1456 x 819. High resolution: 2,691, unshrunk, 69 x 39 patches.

?? Where does a file id help most?
When the same file is sent many times. Base64 bytes are resent on every request, an id is a few bytes.
:::

::: resources
- Docs: [Claude vision](https://platform.claude.com/docs/en/build-with-claude/vision) · sources, limits, tiers, token formula
- Docs: [Claude PDF support](https://platform.claude.com/docs/en/build-with-claude/pdf-support) · page limits, how pages are read, cost
- Docs: [Claude citations](https://platform.claude.com/docs/en/build-with-claude/citations) · page_location, field-per-line extraction
- Docs: [Claude Files API](https://platform.claude.com/docs/en/build-with-claude/files) · upload once, reuse by id
- Docs: [Gemini image understanding](https://ai.google.dev/gemini-api/docs/image-understanding) · formats, limits, tokens
- Docs: [Gemini document processing](https://ai.google.dev/gemini-api/docs/document-processing) · PDF pages, size, tokens
:::

### Multimodal agent patterns

::: plain
A good proofreader does not just read a page once. They look at the picture, decide what kind of page it is, pull out only what is needed, and keep a list of past mistakes to see whether they are improving. Multimodal agents work the same way: pick the right way to show the model each kind of input, keep the number of pictures small, and measure the answers against a list you wrote yourself.
:::

**Screenshots.** A screenshot is an image block like any other. The vision page names screenshot understanding, dense documents and computer use as the cases where the high-resolution tier helps, and also warns that it can use about three times as many tokens as a standard-tier model for the same image. If you do not need the detail, shrink the picture first. Two cautions from the same page. Claude's coordinates are absolute pixels in the image it processed after resizing, and they are approximate, so verify a click target before acting on it. And for computer use and browser use the API rejects an oversized `tool_result` image instead of shrinking it, so the agent code must resize first. Agents that drive a screen are covered in [Coding, browser and computer-use agents](#codingagents). Redact secrets before sending, as in [Production engineering](#production).

**Charts and tables.** Ask for the data, not a description. "Return the bar values as JSON with the axis label and unit" gives something you can check, and "describe this chart" does not. Values read off a chart are estimates, so label them as such and compare them with source data when it exists. The documentation says counts are approximate and images under 200 px can mislead. For a table, the best input is the text layer when one exists. A text PDF gives Claude the extracted text and a picture of the page. For a scan, render each page at a legible resolution (the script used 150 dpi) and ask for one table at a time.

```python
# route.py: decide per PDF whether citations are possible, and render scan pages as PNG for image blocks
import pymupdf, pathlib
from docinputs import image_block, pdf_block

def has_text_layer(path, min_chars=20):
    doc = pymupdf.open(path)
    return sum(len(p.get_text().strip()) for p in doc) >= min_chars

def blocks_for(path):
    """Text PDF: a document block with citations on. Scan: one PNG per page as image blocks, no citations possible."""
    path = pathlib.Path(path)
    if has_text_layer(path):
        return "citations", [pdf_block(path=path, citations=True, title=path.name)]
    out = pathlib.Path("pages"); out.mkdir(exist_ok=True)
    blocks = []
    for i, page in enumerate(pymupdf.open(path)):
        png = out / f"{path.stem}_p{i+1}.png"
        page.get_pixmap(dpi=150).save(png)
        blocks.append(image_block(path=png))
    return "schema_and_rules", blocks

for name in ("invoice_1_text.pdf", "invoice_1_scan.pdf"):
    mode, blocks = blocks_for(f"samples/{name}")
    print(f"{name:20} -> {mode:17} {[b['type'] for b in blocks]}")
```

```text
invoice_1_text.pdf   -> citations         ['document']
invoice_1_scan.pdf   -> schema_and_rules  ['image']
```

**Video.** The Claude documentation read for this section lists no video input, so a video becomes frames. The choice is between sampling at a fixed rate and sampling when the screen changes. The script builds a 24-second, 1-frame-per-second recording with four screens and tries three samplers.

```python
# patterns.py: frame sampling for a screen recording, and the cost of the frames you keep
from PIL import Image, ImageDraw, ImageFont, ImageChops, ImageStat
from docinputs import visual_tokens

font = ImageFont.load_default(size=30)
# a 24-second recording at 1 frame per second: four screens, each shown for several seconds
screens = {0: "Login page", 7: "Dashboard", 8: "Error banner", 15: "Settings"}
frames = []
for t in range(24):
    state = max(k for k in screens if k <= t)
    im = Image.new("RGB", (640, 360), "white"); d = ImageDraw.Draw(im)
    d.text((30, 150), screens[state], font=font, fill="black"); d.rectangle((30, 40, 30 + 60 * (state % 5 + 1), 70), fill="gray")
    frames.append(im)

def fixed(frames, every): return list(range(0, len(frames), every))

def on_change(frames, threshold=2.0):
    keep, prev = [0], frames[0]
    for i, f in enumerate(frames[1:], 1):
        diff = ImageStat.Stat(ImageChops.difference(f.convert("L"), prev.convert("L"))).mean[0]
        if diff > threshold: keep.append(i)
        prev = f
    return keep

def per_frame(): return visual_tokens(640, 360)[1]
needed = {0, 7, 8, 15}                                   # the second at which each screen first appears
for name, idx in (("every 5 s", fixed(frames, 5)), ("every 10 s", fixed(frames, 10)), ("on change", on_change(frames))):
    seen = {max(k for k in screens if k <= i) for i in idx}
    print(f"{name:10} frames={len(idx):2} {idx}  screens seen {len(seen)}/4  tokens={len(idx) * per_frame()}")
print("one 640x360 frame:", per_frame(), "visual tokens | all 24 frames:", 24 * per_frame())
# documented Gemini video numbers (video understanding page, read 2026-12-23): 1 FPS by default, about 100 tokens per second at the default media resolution
print("Gemini default for this clip: about", 24 * 100, "tokens (24 s x about 100 tokens per second)")
```

```text
every 5 s  frames= 5 [0, 5, 10, 15, 20]  screens seen 3/4  tokens=1495
every 10 s frames= 3 [0, 10, 20]  screens seen 3/4  tokens=897
on change  frames= 4 [0, 7, 8, 15]  screens seen 4/4  tokens=1196
one 640x360 frame: 299 visual tokens | all 24 frames: 7176
Gemini default for this clip: about 2400 tokens (24 s x about 100 tokens per second)
```

Every 5 seconds is cheap and still missed a screen, because the "Dashboard" lasted one second. Keeping a frame when the picture changes found all four screens with four frames, and cost 1,196 visual tokens against 7,176 for all 24. If sound matters, add a transcript from a speech-to-text step ([Voice agent architectures](#multimodal)). Gemini accepts video natively:

| | Claude | Gemini (video page, read 2026-12-23) |
| --- | --- | --- |
| Input | Frames you choose, as image blocks | The video file, through the Files API, inline (under 20 MB request) or a public YouTube URL |
| Sampling | Yours | 1 frame per second by default, custom rate above 0 and up to 24 |
| Clipping | Yours | `start_offset` and `end_offset`, and only the clipped part is billed |
| Cost | Visual tokens per frame | About 100 tokens per second at the default resolution, about 300 at high |
| Length | Limited by images per request | Up to 3 hours at low resolution, 1 hour at high, for 1M-context models |

The Gemini SDK has a `VideoMetadata` type with `start_offset`, `end_offset` and `fps`, which was constructed in the script of the previous topic, but no video was sent. Measure both paths on your own clips. The free route is `gemini-3.6-flash` through [Building agents with real models](#realmodels), after checking the free-tier video allowance on the pricing page.

[[fig:multimodal_cost]]

**Cost per image.** Cost is tokens times the rate, and the tokens come from the formula in the previous topic. A 1000 x 700 invoice is 900 tokens. A 640 x 360 frame is 299. A full-HD screenshot is 1,560 on a standard-tier model and 2,691 on a high-resolution one, and a 4K screenshot is 4,784 on the high-resolution tier. At the vision page's example rates of $1 and $4 per million input tokens, 1,000 invoices cost $0.90 and $3.60 for images alone, before the question and the reply. To lower the bill, send smaller and fewer pictures (crop, skip duplicate frames), use a cheaper model for easy pages and the half-price Batches API for bulk work ([Batch, Files and the usage and cost APIs](#claudeplatform)). A file id saves request size, not tokens. Adding or removing images invalidates part of a prompt cache ([prompt caching](#claudeplatform)).

**Evaluating the output.** An answer that parses is not an answer that is right, as invoice 5 showed. Write the known answers for a set of real documents, then score each field.

[[fig:multimodal_eval]]

Use exact match for text after trimming spaces and case, and a tolerance for numbers (a cent for money, wider for chart values). Compare dates after parsing and lists by key where one exists. Report two numbers: field accuracy (all fields) and documents exactly right (no touch-up needed), because one wrong total in a good document is the costly error. Then sort failures into misread, missing and invented.

```python
# mmeval.py: score extracted invoices against known answers, field by field
import json, random

def norm(s): return " ".join(str(s).lower().split())
def num_eq(a, b, tol=0.01): return abs(float(a) - float(b)) <= tol

def score(pred, truth):
    """Return {field: bool}. Text fields: exact after trimming case and spaces. Numbers: within 0.01. Items: paired by position."""
    if pred is None: return None
    f = {k: norm(pred[k]) == norm(truth[k]) for k in ("vendor", "invoice_number", "date", "currency")}
    f["total"] = num_eq(pred["total"], truth["total"])
    f["line_count"] = len(pred["line_items"]) == len(truth["line_items"])
    for i, t in enumerate(truth["line_items"]):
        p = pred["line_items"][i] if i < len(pred["line_items"]) else None
        f[f"item{i+1}.description"] = bool(p) and norm(p["description"]) == norm(t["description"])
        for k in ("quantity", "unit_price", "amount"):
            f[f"item{i+1}.{k}"] = bool(p) and num_eq(p[k], t[k])
    return f

truth = json.load(open("samples/truth.json")); pred = json.load(open("predictions.json"))
rows, totals = [], {"fields": 0, "ok": 0, "docs_exact": 0}
header_fields = ["vendor", "invoice_number", "date", "currency", "total", "line_count"]
print(f"{'doc':4} {'fields ok':10} {'exact':6} wrong fields")
wrong_docs = []
for n in range(1, 6):
    s = score(pred[str(n)], truth[n - 1])
    ok = sum(s.values()); bad = [k for k, v in s.items() if not v]
    totals["fields"] += len(s); totals["ok"] += ok; totals["docs_exact"] += not bad
    if bad: wrong_docs.append(n)
    print(f"{n:<4} {ok:>3}/{len(s):<6} {'yes' if not bad else 'no':6} {', '.join(bad) or '-'}")
print(f"field accuracy {totals['ok']}/{totals['fields']} = {totals['ok']/totals['fields']:.1%} | documents exactly right {totals['docs_exact']}/5")

# tolerance matters: the same total, printed two ways
print("tolerance check:", num_eq("110.00", 110.004), num_eq(110.0, 110.02), "| text check:", norm(" Northwind  TRADERS ") == norm("Northwind Traders"))

# human spot check: every failing or flagged document, plus a seeded random sample of the passing ones
random.seed(7)
passing = [n for n in range(1, 6) if n not in wrong_docs]
review = sorted(wrong_docs + random.sample(passing, k=min(1, len(passing))))
print("send to a person:", review, "(failing:", wrong_docs, ")")
```

```text
doc  fields ok  exact  wrong fields
1     14/14     yes    -
2     18/18     yes    -
3     10/10     yes    -
4     14/14     yes    -
5     20/22     no     total, item4.amount
field accuracy 76/78 = 97.4% | documents exactly right 4/5
tolerance check: True False | text check: True
send to a person: [3, 5] (failing: [5] )
```

The predictions were the pipeline's output from the previous topic, so the score of 76 of 78 fields, 4 of 5 documents, describes the scripted replies and is not a benchmark of any model. Five documents is a smoke test, too few to compare two models. Use a few hundred, and follow [Evaluating agents](#eval) for held-out sets and regression gates.

For human spot checks, review every failure, every document the rules flagged and a seeded random sample of the passes (here 1 of 4), so the sample is reproducible and the pass rate is measured. Set the sample rate by risk.

> **Tip:** Checked against the official documentation on 2026-12-23: the Claude vision page (limits, tiers, limitations, coordinates), the PDF and citations pages, and the Gemini video understanding and pricing pages. The sampler, cost arithmetic and scoring ran locally in Python 3.12 with Pillow 13.0.0 and PyMuPDF 2.2. The frame sampler ran on drawn frames, not on a decoded video file (`ffmpeg` and OpenCV were not installed). No Claude or Gemini request was made.

::: deeper
**Frame differences are cheap, not clever.** The sampler compares grey-level pixel differences against a threshold. A blinking cursor or a video ad can trigger it, and a slow fade can hide a real change. Tune the threshold on a few clips, cap the frames per minute and add a minimum gap.

**Order matters.** Send frames in time order, each labelled with its second in a text block, and ask for answers that cite those seconds.

**When a person should read first.** For high-value documents, route a document to a person when the rules fail, when a total is above a limit or when a field is blank, whatever the model reports. The model's own confidence is not a calibrated number unless you have measured it against known answers.

> **Interview:** "How would you evaluate a multimodal extraction agent?" Build a labelled set from real documents, including bad scans and odd layouts. Score field by field with exact text match and numeric tolerance, and report field accuracy and documents exactly right. Split errors into misread, missing and invented, add rule checks as a second signal, and review all failures plus a random sample of passes by hand. Re-run on every model, prompt or schema change, and track accuracy and cost per document together.
:::

::: check
?? Why sample frames when the picture changes and not at a fixed rate?
A fixed rate misses short screens or wastes frames on long static ones. In the demo, change-based sampling found all four screens with four frames, and the 5-second rate found three.

?? Name two reasons a number read from a chart is weaker than a number read from a table.
The chart value is an estimate from bar heights or points, and the documentation says Claude's counts and localisation are approximate. A table cell is printed text.

?? What does "documents exactly right" show that field accuracy hides?
Field accuracy was 97.4 percent, yet one document in five needed fixing. A single wrong field can ruin a document, which is the cost a user feels.
:::

::: resources
- Docs: [Claude vision](https://platform.claude.com/docs/en/build-with-claude/vision) · screenshots, tiers, limitations
- Docs: [Claude vision: coordinates and bounding boxes](https://platform.claude.com/docs/en/build-with-claude/vision-coordinates) · resizing and pixel positions
- Docs: [Claude PDF support](https://platform.claude.com/docs/en/build-with-claude/pdf-support) · page cost, caching, batches
- Docs: [Gemini video understanding](https://ai.google.dev/gemini-api/docs/video-understanding) · sampling, clipping, token cost
- Docs: [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing) · free tier and paid rates
- Docs: [Claude: define success and build evaluations](https://platform.claude.com/docs/en/test-and-evaluate/develop-tests) · test cases and grading
- Video: [Multimodal AI agent architecture: Voice, vision, tools & memory](https://www.youtube.com/watch?v=gg-gXO0tIUY) · Google Cloud Tech, voice, vision, tools and memory in one agent architecture
- Video: [Real time vision for AI agents: Snapshots, streams & Gemini Live API](https://www.youtube.com/watch?v=dNGchf4InU0) · Google Cloud Tech, real-time vision for agents with the Gemini Live API
:::

## Wrap-up

### Cheat sheet

| Idea | Remember |
| --- | --- |
| Claude inputs | `image` block (JPEG, PNG, GIF, WebP) and `document` block (PDF, plain text); sources `base64`, `url`, `file` (file id) |
| Claude output | Text only; no audio or video input in the docs read; video becomes frames |
| Image limits | 100 per request for 200K-context models, 600 for others; 10 MB each; 8000 x 8000 px; over 20 images keep each side under 3,000 px |
| PDF limits | 128 MB request, 600 pages (100 under a 1M window), no password; text plus a page image per page |
| Image tokens | `ceil(w/28) x ceil(h/28)`; standard tier 1,568 px and 1,568 tokens, high resolution 2,576 px and 4,784 |
| Order | Image or PDF first, question after |
| Files API | Upload once, reference by `file_id`; no beta header; saves request size, not tokens |
| Citations | `citations: {"enabled": true}`; PDFs give `page_location` (1-indexed pages, exclusive end); not for images or scans |
| Citations and schema | Cannot be combined (400); use one `field: value` line per field |
| Structured output | `output_config.format`; parse only on `end_turn`; add your own rule checks |
| Bulk work | Message Batches, half price, `custom_id` per document; test one request normally first |
| Gemini input | Images up to 3,600 per request, PDFs up to 1,000 pages and 50 MB, native video, Files API files kept 48 hours |
| Gemini video | 1 frame per second by default, about 100 tokens per second, clipping with offsets |
| Evaluation | Known answers, exact text after trimming, numeric tolerance, field accuracy and documents exactly right |
| Human checks | All failures and flagged documents, plus a seeded sample of passes |
| Free route | `gemini-3.6-flash` through [Building agents with real models](#realmodels); test one image call first |

### Practice

::: try
**1. Count the tokens.** A phone screenshot is 1170 x 2532 px. How many visual tokens does it cost on a standard-tier model and on a high-resolution one? Use `visual_tokens` from the first topic.
:::

?? Answer to 1
The long edge is 2,532 px. The standard tier shrinks the image to 724 x 1568 (its long-edge limit) and the cost is `ceil(724/28) x ceil(1568/28)` = 26 x 56 = 1,456 tokens. The high-resolution tier allows 2,576 px, so nothing is shrunk: `ceil(1170/28) x ceil(2532/28)` = 42 x 91 = 3,822 tokens, under its 4,784 cap. Both numbers come from `visual_tokens`, which reproduces the documentation's table.

::: try
**2. Build: scanned invoice PDF to validated JSON with citations and an evaluation.** Using the sample files, write a pipeline that takes any invoice PDF, extracts a table of line items into the `Invoice` schema, validates it with the rule checks, and scores five invoices against known answers. Use citations where the PDF has a text layer. State what you do for a scan.
:::

?? A solution to 2
1. Route by text layer. A text PDF takes the `document` block with citations on and the one-line-per-field prompt, and each `cited_text` is checked against the PDF page. A scan has no citations (Claude cannot cite images), so it takes page images and structured output, and relies on rule checks and review. `route.py` from this topic does the routing (output: the text PDF goes to `citations`, the scan to `schema_and_rules`).
2. For the schema path reuse `extract()` from the first topic, with one `image` block per page and the same retry on failures.
3. For the citation path reuse `parse_lines` and `quote_on_page` from `docs_flow.py`, and ask for the line items as numbered lines such as `item1: Widget A | 4 | 12.50 | 50.00`, so each line gets its own citation. Parse the line into the same `Invoice` model afterwards and run `check_business_rules`.
4. Score with `mmeval.py` against `samples/truth.json` and send failures and one random pass to a person.
5. Check: for the five generated invoices with scripted replies the score was 76 of 78 fields and 4 of 5 documents. With a real model, expect different numbers: report them, and do not tune the prompt on the same five documents. Write a larger set before comparing prompts.

::: try
**3. Choose the sampler.** A 10-minute screen recording shows a person using a web app, with a new screen every 20 to 60 seconds, and you must list every screen. Compare fixed-rate and change-based sampling, estimate the token cost of each for a 1280 x 720 frame, and say when you would use Gemini's native video instead.
:::

?? Answer to 3
A 1280 x 720 frame is `ceil(1280/28) x ceil(720/28)` = 46 x 26 = 1,196 visual tokens. Fixed rate every 10 seconds gives 60 frames, about 71,760 tokens, and wastes most of them on unchanged screens. Change-based sampling with a minimum gap of 5 seconds should keep roughly one frame per screen, perhaps 20 to 40 frames, plus some false triggers. Gemini's default is 1 frame per second at about 100 tokens per second, so 600 seconds is about 60,000 tokens, and it also hears the audio. Use native video when sound matters or the footage is not a screen. Use change-based frames when the content is a screen and you want to control cost and order. Test both on a few recordings against a list of the real screens.

::: try
**4. Spot the weak score.** A team reports "98 percent accuracy" for their invoice extractor on 20 invoices. List three questions you would ask before trusting the number.
:::

?? Answer to 4
(1) Is it field accuracy or documents exactly right? 98 percent of fields can still mean several documents need fixes. (2) Who wrote the known answers, and were the same invoices used to tune the prompt? A tuned-on set overstates accuracy. (3) Do the 20 include bad scans, rotated pages and odd layouts, and how were numbers compared (tolerance, normalisation)? Also ask for confidence in the figure: with 20 documents one error moves the rate by 5 points, so a larger set is needed.

### What comes next

You can now send pictures, pages and files to Claude and Gemini, extract validated data with citations where the document allows them, estimate what each image costs and score the results against known answers. The next section, **Building agents with real models** ([Building agents with real models](#realmodels)), puts the same agent on Claude, LangChain, LangGraph, Google ADK and the Claude Agent SDK, with free Gemini and Ollama options, and shows how to switch providers with one configuration line.
