from __future__ import annotations

import asyncio
import json
import logging
import urllib.parse

import websockets

from config import Config

logger = logging.getLogger("Deepgram")

DEEPGRAM_WS_URL = "wss://api.deepgram.com/v1/listen"


class DeepgramService:
    """
    Talks to Deepgram's streaming STT over a raw WebSocket instead of the
    deepgram-sdk package.

    Why not the SDK: it went through a breaking v3 -> v5 rewrite (method
    names, client architecture, and the whole event system changed —
    `LiveTranscriptionEvents`/`.on()` from your old code is the PRE-v5 API).
    Pinning code to whatever the SDK happens to expose today is exactly the
    kind of thing that silently breaks in a few months, which is the same
    trap that already bit the Cerebras/Groq model IDs in this project.

    The documented wire protocol (query params + JSON message types) is far
    more stable, and this is the same protocol already validated working
    end-to-end in this project's Node.js version.

    Usage:
        dg = DeepgramService(
            sample_rate=48000,
            on_interim=...,
            on_final_segment=...,
            on_utterance_end=...,
            on_speech_started=...,
        )
        await dg.connect()      # blocks until Deepgram is actually ready
        await dg.send_audio(pcm_bytes)
        await dg.close()
    """

    def __init__(
        self,
        sample_rate: int,
        on_interim=None,
        on_final_segment=None,
        on_utterance_end=None,
        on_speech_started=None,
    ):
        self.sample_rate = sample_rate
        self.on_interim = on_interim
        self.on_final_segment = on_final_segment
        self.on_utterance_end = on_utterance_end
        self.on_speech_started = on_speech_started

        self._ws = None
        self._listen_task: asyncio.Task | None = None
        self._closed = False

    async def connect(self):
        params = {
            "model": "nova-3",
            "language": "en",
            "encoding": "linear16",
            "sample_rate": str(self.sample_rate),
            "channels": "1",
            "smart_format": "true",
            "interim_results": "true",
            "endpointing": "400",        # ms of silence before a segment is finalized
            "utterance_end_ms": "1000",  # ms of silence before the whole utterance is over
            "vad_events": "true",        # emits SpeechStarted
        }
        url = f"{DEEPGRAM_WS_URL}?{urllib.parse.urlencode(params)}"

        # NOTE: `additional_headers` is correct for websockets >= 13. If
        # you're on an older pinned version and get a TypeError here, your
        # installed version wants `extra_headers` instead — same argument,
        # the lib just renamed it.
        self._ws = await websockets.connect(
            url,
            additional_headers={"Authorization": f"token {Config.DEEPGRAM_API_KEY}"},
        )
        logger.info("Deepgram connection open")

        # Start the listener task and hand back control to the caller.
        # Deepgram is now genuinely ready to receive audio — this is the
        # exact point that was missing in the previous version of this
        # code, where the connection was only "started" inside a `finally`
        # block after the session had already been torn down.
        self._listen_task = asyncio.create_task(self._listen())

    async def _listen(self):
        try:
            async for raw in self._ws:
                try:
                    msg = json.loads(raw)
                except (json.JSONDecodeError, TypeError):
                    continue

                msg_type = msg.get("type")

                if msg_type == "SpeechStarted":
                    if self.on_speech_started:
                        self.on_speech_started()

                elif msg_type == "Results":
                    alternatives = (msg.get("channel") or {}).get("alternatives") or [{}]
                    transcript = (alternatives[0].get("transcript") or "").strip()
                    if not transcript:
                        continue
                    if msg.get("is_final"):
                        if self.on_final_segment:
                            self.on_final_segment(transcript)
                    else:
                        if self.on_interim:
                            self.on_interim(transcript)

                elif msg_type == "UtteranceEnd":
                    if self.on_utterance_end:
                        self.on_utterance_end()

        except websockets.exceptions.ConnectionClosed as e:
            if not self._closed:
                logger.warning(f"Deepgram connection closed unexpectedly: code={e.code} reason={e.reason}")
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Deepgram listen loop error")

    async def send_audio(self, pcm: bytes):
        if self._ws is None:
            return
        try:
            await self._ws.send(pcm)
        except websockets.exceptions.ConnectionClosed:
            pass

    async def close(self):
        self._closed = True
        if self._listen_task:
            self._listen_task.cancel()
        if self._ws is not None:
            try:
                await self._ws.close()
            except Exception:
                pass