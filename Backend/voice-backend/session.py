from __future__ import annotations

import asyncio
import contextlib
import logging
import httpx

from config import Config
from services.conversation import Conversation
from services.llm import llm
from services.groq_stt import groq_stt  # Replaces Deepgram

logger = logging.getLogger("VoiceSession")

# Punctuation that ends a sentence.
_SENTENCE_END_CHARS = (".", "!", "?")

# If the model hasn't produced terminal punctuation after this many words,
# split at the last whitespace anyway. This is what actually lowers
# time-to-first-audio: we stop waiting for a full sentence.
_WORD_TRIGGER_COUNT = 12

# Timeout for the TTS HTTP call. 15s was generous for what should be a
# fast synthesis call; 6s gives headroom without masking real slowness.
_TTS_TIMEOUT_SECONDS = 6.0


class VoiceSession:
    def __init__(self, websocket, sample_rate: int):
        self.websocket = websocket
        self.sample_rate = sample_rate
        self.conversation = Conversation()

        # Buffer to hold raw audio bytes locally until the user finishes speaking
        self._audio_buffer = bytearray() 
        
        self._turn_task: asyncio.Task | None = None
        self._closed = False
        self._audio_bytes_received = 0
        self._last_logged_bytes = 0

        self._http = httpx.AsyncClient(timeout=_TTS_TIMEOUT_SECONDS)

    # ------------------------------------------------------------
    # Lifecycle
    # ------------------------------------------------------------

    async def start(self):
        # No WebSockets to initialize for STT. We are instantly ready.
        await self._send_json({"type": "ready"})

    async def handle_audio(self, pcm: bytes):
        """Called repeatedly as audio streams in from the React frontend."""
        self._audio_bytes_received += len(pcm)
        self._audio_buffer.extend(pcm)
        
        if self._audio_bytes_received - self._last_logged_bytes >= 96000:
            logger.info(f"Audio received from client so far: {self._audio_bytes_received} bytes")
            self._last_logged_bytes = self._audio_bytes_received

    async def handle_control(self, message: dict):
        """Handles manual tap commands from the React frontend."""
        if message.get("type") == "end":
            logger.info("Manual end triggered. Sending audio to Groq Whisper.")
            if self._audio_buffer:
                # Copy the buffer and clear it immediately so we are ready for the next turn
                audio_to_process = self._audio_buffer.copy()
                self._audio_buffer.clear()
                
                # Fire and forget the transcription task so the websocket loop isn't blocked
                asyncio.create_task(self._process_audio_and_reply(audio_to_process))
                
        elif message.get("type") == "interrupt":
            # Clear any audio they were saying while interrupting
            self._audio_buffer.clear()
            if self._turn_task and not self._turn_task.done():
                logger.info("Client requested interrupt. Cancelling turn.")
                self._turn_task.cancel()

    async def _process_audio_and_reply(self, pcm_bytes: bytearray):
        """Sends the audio chunk to Groq, gets text, and starts the LLM pipeline."""
        try:
            transcript = await groq_stt.transcribe(pcm_bytes, self.sample_rate)
            if transcript:
                self._start_turn(transcript)
            else:
                # If Groq returns empty string (e.g., it was just background noise)
                logger.info("Groq transcript was empty.")
                await self._send_json({"type": "done"})
        except Exception as e:
            logger.error(f"STT Pipeline Error: {e}")
            await self._send_json({"type": "error", "message": "Failed to transcribe audio."})

    async def close(self):
        self._closed = True
        logger.info(f"Total audio received from client: {self._audio_bytes_received} bytes")
        if self._turn_task and not self._turn_task.done():
            self._turn_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._turn_task
        await self._http.aclose()


    # ------------------------------------------------------------
    # Conversation Turn: Async Streaming Queue
    # ------------------------------------------------------------

    def _start_turn(self, transcript: str):
        if self._turn_task and not self._turn_task.done():
            logger.info("New turn started — cancelling previous in-flight turn.")
            self._turn_task.cancel()
            asyncio.create_task(self._send_json({"type": "interrupted"}))

        self._turn_task = asyncio.create_task(self._run_turn(transcript))

    async def _run_turn(self, transcript: str):
        worker_task = None
        try:
            logger.info(f"Transcript: {transcript}")
            await self._send_json({"type": "transcript", "text": transcript})

            self.conversation.add_user(transcript)

            full_reply = ""
            current_sentence = ""
            word_count = 0

            # 1. Queue to hold sentences ready for TTS
            tts_queue: asyncio.Queue[str | None] = asyncio.Queue()

            # 2. Background worker that pulls sentences and synthesizes audio instantly
            async def tts_worker():
                while True:
                    sentence = await tts_queue.get()
                    try:
                        if sentence is None:  # Sentinel value to kill worker
                            break
                        await self._send_json({"type": "reply_chunk", "text": sentence})
                        await self._synthesize_and_send(sentence)
                    finally:
                        # Always mark done, even on cancellation or error,
                        # so a future queue.join() can't deadlock.
                        tts_queue.task_done()

            worker_task = asyncio.create_task(tts_worker())

            # 3. Stream tokens from the LLM
            async for token in llm.generate_stream(self.conversation.history()):
                full_reply += token
                current_sentence += token

                # Only bother checking for a boundary when this token could
                # plausibly contain one — avoids scanning on every token.
                has_punct = any(ch in _SENTENCE_END_CHARS for ch in token)

                if has_punct:
                    split_index = _find_sentence_end(current_sentence)
                    if split_index is not None:
                        sentence_to_speak = current_sentence[:split_index].strip()
                        current_sentence = current_sentence[split_index:]
                        word_count = 0
                        if sentence_to_speak:
                            await tts_queue.put(sentence_to_speak)
                        continue

                # 4. Fallback: don't wait indefinitely for punctuation.
                # Once we've accumulated enough words and hit a natural
                # word boundary, flush what we have so TTS can start.
                if token.strip() == "" or token.endswith((" ", "\n")):
                    word_count += 1
                    if word_count >= _WORD_TRIGGER_COUNT:
                        last_space = current_sentence.rfind(" ")
                        if last_space > 0:
                            sentence_to_speak = current_sentence[:last_space].strip()
                            current_sentence = current_sentence[last_space:]
                            word_count = 0
                            if sentence_to_speak:
                                await tts_queue.put(sentence_to_speak)

            # 5. Flush any leftover words after the LLM finishes
            if current_sentence.strip():
                await tts_queue.put(current_sentence.strip())

            # 6. Shut down worker safely
            await tts_queue.put(None)
            await worker_task

            self.conversation.add_assistant(full_reply.strip())
            logger.info(f'Full Reply Logged: "{full_reply.strip()}"')
            await self._send_json({"type": "done"})

        except asyncio.CancelledError:
            logger.info("Turn cancelled (barged in). Audio stream terminated.")
            if worker_task and not worker_task.done():
                worker_task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await worker_task
            raise
        except Exception as e:
            logger.exception("Pipeline error")
            await self._send_json({"type": "error", "message": str(e)})
            if worker_task and not worker_task.done():
                worker_task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await worker_task

    async def _synthesize_and_send(self, text: str) -> int:
        bytes_sent = 0
        carry = b""

        try:
            async with self._http.stream(
                "POST", Config.TTS_URL, json={"text": text, "lang": "en"}
            ) as response:
                response.raise_for_status()
                async for chunk in response.aiter_bytes():
                    if self._closed:
                        return bytes_sent

                    buf = carry + chunk
                    if len(buf) % 2 != 0:
                        carry = buf[-1:]
                        buf = buf[:-1]
                    else:
                        carry = b""

                    if buf:
                        await self._send_bytes(buf)
                        bytes_sent += len(buf)
        except asyncio.CancelledError:
            # Let cancellation propagate so the `async with` context manager
            # closes the underlying stream/connection cleanly.
            raise
        except Exception as e:
            logger.error(f"TTS Streaming Error: {e}")

        return bytes_sent

    # ------------------------------------------------------------
    # Outbound helpers
    # ------------------------------------------------------------

    async def _send_json(self, data: dict):
        if self._closed:
            return
        try:
            await self.websocket.send_json(data)
        except Exception:
            pass

    async def _send_bytes(self, data: bytes):
        if self._closed:
            return
        try:
            await self.websocket.send_bytes(data)
        except Exception:
            pass


def _find_sentence_end(text: str) -> int | None:
    """
    Return the index just past the first sentence-ending punctuation run
    that is followed by whitespace or end-of-string, or None if no such
    boundary exists yet. Plain string scanning, no regex — and callers
    only invoke this when the latest token actually contains punctuation.
    """
    for i, ch in enumerate(text):
        if ch in _SENTENCE_END_CHARS:
            j = i + 1
            while j < len(text) and text[j] in _SENTENCE_END_CHARS:
                j += 1
            if j == len(text) or text[j].isspace():
                return j
    return None




# from __future__ import annotations

# import asyncio
# import contextlib
# import logging
# import httpx

# from config import Config
# from services.conversation import Conversation
# from services.llm import llm
# # from services.groq_stt import groq_stt  
# from services.local_stt import local_stt

# logger = logging.getLogger("VoiceSession")

# # Punctuation that ends a sentence.
# _SENTENCE_END_CHARS = (".", "!", "?")

# # If the model hasn't produced terminal punctuation after this many words,
# # split at the last whitespace anyway. This is what actually lowers
# # time-to-first-audio: we stop waiting for a full sentence.
# _WORD_TRIGGER_COUNT = 12

# # Timeout for the TTS HTTP call. 15s was generous for what should be a
# # fast synthesis call; 6s gives headroom without masking real slowness.
# _TTS_TIMEOUT_SECONDS = 6.0


# class VoiceSession:
#     def __init__(self, websocket, sample_rate: int):
#         self.websocket = websocket
#         self.sample_rate = sample_rate
#         self.conversation = Conversation()

#         # Buffer to hold raw audio bytes locally until the user finishes speaking
#         self._audio_buffer = bytearray() 
        
#         self._turn_task: asyncio.Task | None = None
#         self._closed = False
#         self._audio_bytes_received = 0
#         self._last_logged_bytes = 0

#         self._http = httpx.AsyncClient(timeout=_TTS_TIMEOUT_SECONDS)

#     # ------------------------------------------------------------
#     # Lifecycle
#     # ------------------------------------------------------------

#     async def start(self):
#         # No WebSockets to initialize for STT. We are instantly ready.
#         await self._send_json({"type": "ready"})

#     async def handle_audio(self, pcm: bytes):
#         """Called repeatedly as audio streams in from the React frontend."""
#         self._audio_bytes_received += len(pcm)
#         self._audio_buffer.extend(pcm)
        
#         if self._audio_bytes_received - self._last_logged_bytes >= 96000:
#             logger.info(f"Audio received from client so far: {self._audio_bytes_received} bytes")
#             self._last_logged_bytes = self._audio_bytes_received

#     async def handle_control(self, message: dict):
#         """Handles manual tap commands from the React frontend."""
#         if message.get("type") == "end":
#             logger.info("Manual end triggered. Sending audio to Groq Whisper.")
#             if self._audio_buffer:
#                 # Copy the buffer and clear it immediately so we are ready for the next turn
#                 audio_to_process = self._audio_buffer.copy()
#                 self._audio_buffer.clear()
                
#                 # Fire and forget the transcription task so the websocket loop isn't blocked
#                 asyncio.create_task(self._process_audio_and_reply(audio_to_process))
                
#         elif message.get("type") == "interrupt":
#             # Clear any audio they were saying while interrupting
#             self._audio_buffer.clear()
#             if self._turn_task and not self._turn_task.done():
#                 logger.info("Client requested interrupt. Cancelling turn.")
#                 self._turn_task.cancel()

#     async def _process_audio_and_reply(self, pcm_bytes: bytearray):
#         """Sends the audio chunk to Local Whisper, gets text, and starts the LLM pipeline."""
#         try:
#             # ONLY THIS LINE CHANGES
#             transcript = await local_stt.transcribe(pcm_bytes, self.sample_rate)
            
#             if transcript:
#                 self._start_turn(transcript)
#             else:
#                 logger.info("Transcript was empty.")
#                 await self._send_json({"type": "done"})
#         except Exception as e:
#             logger.error(f"STT Pipeline Error: {e}")
#             await self._send_json({"type": "error", "message": "Failed to transcribe audio."})

#     async def close(self):
#         self._closed = True
#         logger.info(f"Total audio received from client: {self._audio_bytes_received} bytes")
#         if self._turn_task and not self._turn_task.done():
#             self._turn_task.cancel()
#             with contextlib.suppress(asyncio.CancelledError):
#                 await self._turn_task
#         await self._http.aclose()


#     # ------------------------------------------------------------
#     # Conversation Turn: Async Streaming Queue
#     # ------------------------------------------------------------

#     def _start_turn(self, transcript: str):
#         if self._turn_task and not self._turn_task.done():
#             logger.info("New turn started — cancelling previous in-flight turn.")
#             self._turn_task.cancel()
#             asyncio.create_task(self._send_json({"type": "interrupted"}))

#         self._turn_task = asyncio.create_task(self._run_turn(transcript))

#     async def _run_turn(self, transcript: str):
#         worker_task = None
#         try:
#             logger.info(f"Transcript: {transcript}")
#             await self._send_json({"type": "transcript", "text": transcript})

#             self.conversation.add_user(transcript)

#             full_reply = ""
#             current_sentence = ""
#             word_count = 0

#             # 1. Queue to hold sentences ready for TTS
#             tts_queue: asyncio.Queue[str | None] = asyncio.Queue()

#             # 2. Background worker that pulls sentences and synthesizes audio instantly
#             async def tts_worker():
#                 while True:
#                     sentence = await tts_queue.get()
#                     try:
#                         if sentence is None:  # Sentinel value to kill worker
#                             break
#                         await self._send_json({"type": "reply_chunk", "text": sentence})
#                         await self._synthesize_and_send(sentence)
#                     finally:
#                         # Always mark done, even on cancellation or error,
#                         # so a future queue.join() can't deadlock.
#                         tts_queue.task_done()

#             worker_task = asyncio.create_task(tts_worker())

#             # 3. Stream tokens from the LLM
#             async for token in llm.generate_stream(self.conversation.history()):
#                 full_reply += token
#                 current_sentence += token

#                 # Only bother checking for a boundary when this token could
#                 # plausibly contain one — avoids scanning on every token.
#                 has_punct = any(ch in _SENTENCE_END_CHARS for ch in token)

#                 if has_punct:
#                     split_index = _find_sentence_end(current_sentence)
#                     if split_index is not None:
#                         sentence_to_speak = current_sentence[:split_index].strip()
#                         current_sentence = current_sentence[split_index:]
#                         word_count = 0
#                         if sentence_to_speak:
#                             await tts_queue.put(sentence_to_speak)
#                         continue

#                 # 4. Fallback: don't wait indefinitely for punctuation.
#                 # Once we've accumulated enough words and hit a natural
#                 # word boundary, flush what we have so TTS can start.
#                 if token.strip() == "" or token.endswith((" ", "\n")):
#                     word_count += 1
#                     if word_count >= _WORD_TRIGGER_COUNT:
#                         last_space = current_sentence.rfind(" ")
#                         if last_space > 0:
#                             sentence_to_speak = current_sentence[:last_space].strip()
#                             current_sentence = current_sentence[last_space:]
#                             word_count = 0
#                             if sentence_to_speak:
#                                 await tts_queue.put(sentence_to_speak)

#             # 5. Flush any leftover words after the LLM finishes
#             if current_sentence.strip():
#                 await tts_queue.put(current_sentence.strip())

#             # 6. Shut down worker safely
#             await tts_queue.put(None)
#             await worker_task

#             self.conversation.add_assistant(full_reply.strip())
#             logger.info(f'Full Reply Logged: "{full_reply.strip()}"')
#             await self._send_json({"type": "done"})

#         except asyncio.CancelledError:
#             logger.info("Turn cancelled (barged in). Audio stream terminated.")
#             if worker_task and not worker_task.done():
#                 worker_task.cancel()
#                 with contextlib.suppress(asyncio.CancelledError):
#                     await worker_task
#             raise
#         except Exception as e:
#             logger.exception("Pipeline error")
#             await self._send_json({"type": "error", "message": str(e)})
#             if worker_task and not worker_task.done():
#                 worker_task.cancel()
#                 with contextlib.suppress(asyncio.CancelledError):
#                     await worker_task

#     async def _synthesize_and_send(self, text: str) -> int:
#         bytes_sent = 0
#         carry = b""

#         try:
#             async with self._http.stream(
#                 "POST", Config.TTS_URL, json={"text": text, "lang": "en"}
#             ) as response:
#                 response.raise_for_status()
#                 async for chunk in response.aiter_bytes():
#                     if self._closed:
#                         return bytes_sent

#                     buf = carry + chunk
#                     if len(buf) % 2 != 0:
#                         carry = buf[-1:]
#                         buf = buf[:-1]
#                     else:
#                         carry = b""

#                     if buf:
#                         await self._send_bytes(buf)
#                         bytes_sent += len(buf)
#         except asyncio.CancelledError:
#             # Let cancellation propagate so the `async with` context manager
#             # closes the underlying stream/connection cleanly.
#             raise
#         except Exception as e:
#             logger.error(f"TTS Streaming Error: {e}")

#         return bytes_sent

#     # ------------------------------------------------------------
#     # Outbound helpers
#     # ------------------------------------------------------------

#     async def _send_json(self, data: dict):
#         if self._closed:
#             return
#         try:
#             await self.websocket.send_json(data)
#         except Exception:
#             pass

#     async def _send_bytes(self, data: bytes):
#         if self._closed:
#             return
#         try:
#             await self.websocket.send_bytes(data)
#         except Exception:
#             pass


# def _find_sentence_end(text: str) -> int | None:
#     """
#     Return the index just past the first sentence-ending punctuation run
#     that is followed by whitespace or end-of-string, or None if no such
#     boundary exists yet. Plain string scanning, no regex — and callers
#     only invoke this when the latest token actually contains punctuation.
#     """
#     for i, ch in enumerate(text):
#         if ch in _SENTENCE_END_CHARS:
#             j = i + 1
#             while j < len(text) and text[j] in _SENTENCE_END_CHARS:
#                 j += 1
#             if j == len(text) or text[j].isspace():
#                 return j
#     return None