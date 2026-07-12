# import os
# import re

# # Force Python to see the cuDNN folder
# try:
#     os.add_dll_directory(r"C:\tools\cudnn-9\bin")
# except Exception:
#     pass

# # Hijack PyTorch's hidden CUDA 12 DLLs to fix the missing 'cublas' error
# try:
#     import torch
#     torch_lib_path = os.path.join(os.path.dirname(torch.__file__), 'lib')
#     os.add_dll_directory(torch_lib_path)
# except Exception:
#     pass

# # Tell ONNX to use the GPU
# os.environ["ONNX_PROVIDER"] = "CUDAExecutionProvider"

# import json
# import time
# import asyncio
# import logging
# import numpy as np
# from fastapi import FastAPI
# from fastapi.middleware.cors import CORSMiddleware
# from pydantic import BaseModel
# from livekit import api, rtc
# from dotenv import load_dotenv

# load_dotenv()

# # Configure unified logging
# logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(name)s - %(message)s")
# logger = logging.getLogger("WebRTCWorker")

# from services.groq_stt import groq_stt
# from services.llm import llm
# from kokoro_tts import kokoro_tts

# os.environ["LIVEKIT_API_KEY"] = "devkey"
# os.environ["LIVEKIT_API_SECRET"] = "secret"
# LIVEKIT_URL = "ws://localhost:7880"

# app = FastAPI()
# app.add_middleware(
#     CORSMiddleware, allow_origins=["*"], allow_credentials=True, allow_methods=["*"], allow_headers=["*"],
# )

# # --- Global Orchestration State ---
# room = None
# ai_audio_source = None
# user_audio_buffer = bytearray()
# user_sample_rate = 48000

# worker_task = None
# warmup_task = None
# kokoro_warmup_task = None

# # --- Audio Playback Queue ---
# audio_playback_queue = asyncio.Queue()
# playback_task = None
# is_playing = False  

# # --- State Flags & Task Tracking ---
# is_processing = False
# current_turn_task = None 


# class TokenRequest(BaseModel):
#     participant_name: str


# @app.post("/get_token")
# async def get_token(req: TokenRequest):
#     token = api.AccessToken(os.getenv("LIVEKIT_API_KEY"), os.getenv("LIVEKIT_API_SECRET")) \
#         .with_identity(req.participant_name) \
#         .with_grants(api.VideoGrants(room_join=True, room="voice-assistant-room"))
#     return {"token": token.to_jwt()}


# async def livekit_worker():
#     global room, ai_audio_source
#     try:
#         room = rtc.Room()
#         ai_audio_source = rtc.AudioSource(24000, 1)

#         @room.on("track_subscribed")
#         def on_track_subscribed(track: rtc.Track, publication: rtc.RemoteTrackPublication, participant: rtc.RemoteParticipant, *args, **kwargs):
#             if track.kind == rtc.TrackKind.KIND_AUDIO:
#                 asyncio.create_task(process_user_audio(track))

#         @room.on("data_received")
#         def on_data_received(data_packet, *args, **kwargs):
#             global user_audio_buffer, current_turn_task, is_processing
#             try:
#                 raw_data = data_packet if isinstance(data_packet, bytes) else data_packet.data
#                 msg = json.loads(raw_data.decode('utf-8'))

#                 if msg.get("type") == "end":
#                     logger.info("Received explicit 'end' command from UI.")
#                     if current_turn_task and not current_turn_task.done():
#                         current_turn_task.cancel()
#                     current_turn_task = asyncio.create_task(process_turn())

#                 elif msg.get("type") == "interrupt":
#                     logger.info("Received explicit 'interrupt' command from UI.")
                    
#                     if current_turn_task and not current_turn_task.done():
#                         current_turn_task.cancel()
                        
#                     _reset_playback_state()
#                     user_audio_buffer.clear()
#                     is_processing = False  # Instantly free the mic for the next turn
#             except Exception:
#                 pass

#         server_token = api.AccessToken("devkey", "secret").with_identity("ai-backend").with_grants(api.VideoGrants(room_join=True, room="voice-assistant-room")).to_jwt()
#         await room.connect(LIVEKIT_URL, server_token)
#         logger.info("Successfully joined WebRTC room.")

#         ai_track = rtc.LocalAudioTrack.create_audio_track("ai-voice", ai_audio_source)
#         await room.local_participant.publish_track(ai_track)

#     except Exception as e:
#         logger.error(f"Critical Worker Error: {e}")


# def _reset_playback_state():
#     """Clears the playback queue instantly."""
#     global is_playing
#     is_playing = False # This flag tells the playback loop to abort its current audio chunk
#     while not audio_playback_queue.empty():
#         try:
#             audio_playback_queue.get_nowait()
#         except asyncio.QueueEmpty:
#             break


# async def process_user_audio(track: rtc.Track):
#     """Records audio strictly when the AI isn't processing or speaking."""
#     global user_audio_buffer, user_sample_rate, is_processing
#     audio_stream = rtc.AudioStream(track)

#     async for event in audio_stream:
#         if is_processing:
#             continue

#         frame_bytes = event.frame.data
#         user_sample_rate = event.frame.sample_rate

#         samples = np.frombuffer(bytes(frame_bytes), dtype=np.int16)
#         if np.any(samples): 
#             user_audio_buffer.extend(frame_bytes)


# async def process_turn():
#     global user_audio_buffer, user_sample_rate, is_processing

#     is_processing = True

#     try:
#         if not user_audio_buffer:
#             logger.warning("Buffer empty on turn end, skipping.")
#             return

#         try:
#             ui_signal = json.dumps({"type": "transcript"}).encode('utf-8')
#             await room.local_participant.publish_data(ui_signal)
#         except Exception:
#             pass

#         audio_bytes = bytearray(user_audio_buffer)
#         user_audio_buffer.clear()

#         stt_start = time.time()
#         transcript = await groq_stt.transcribe(audio_bytes, user_sample_rate)
#         logger.info(f"⏱️ STT Time: {time.time() - stt_start:.2f}s | Transcript: '{transcript}'")

#         if not transcript:
#             return

#         history = [
#             {
#                 "role": "system",
#                 "content": (
#                     "You are a helpful, conversational voice assistant. "
#                     "Keep your responses natural, engaging, and brief. "
#                     "Do not use markdown, bolding, or special characters."
#                 )
#             },
#             {"role": "user", "content": transcript}
#         ]
        
#         sentence_buffer = ""
#         is_first_chunk = True
#         llm_start = time.time()

#         async for token in llm.generate_stream(history):
#             # This sleep yields control. If the user interrupts, it natively raises CancelledError!
#             await asyncio.sleep(0) 

#             if token:
#                 sentence_buffer += token

#                 if is_first_chunk:
#                     words = sentence_buffer.split()
#                     # Trigger aggressively on the first few words to lower latency
#                     if len(words) >= 2 or any(p in token for p in [".", "!", "?", "\n", ","]):
#                         logger.info(f"⏱️ LLM -> TTS Trigger Time: {time.time() - llm_start:.2f}s")
#                         await send_sentence_to_livekit(sentence_buffer)
#                         sentence_buffer = ""
#                         is_first_chunk = False
#                         continue

#                 if any(punctuation in token for punctuation in [".", "!", "?", "\n"]):
#                     sentences = re.split(r'(?<=[.!?\n])\s+', sentence_buffer)
#                     for sentence in sentences[:-1]:
#                         await send_sentence_to_livekit(sentence)
#                     sentence_buffer = sentences[-1]

#         if sentence_buffer.strip():
#             await send_sentence_to_livekit(sentence_buffer)

#         # Keep processing locked until the audio queue finishes playing
#         while not audio_playback_queue.empty() or is_playing:
#             await asyncio.sleep(0.1)

#     except asyncio.CancelledError:
#         logger.info("Process turn was explicitly cancelled via user interrupt.")
#         _reset_playback_state()
#         raise 
#     except Exception as e:
#         logger.error(f"AI Pipeline failed: {e}")
#         try:
#             await room.local_participant.publish_data(json.dumps({"type": "error"}).encode('utf-8'))
#         except Exception:
#             pass
#     finally:
#         is_processing = False
#         try:
#             await room.local_participant.publish_data(json.dumps({"type": "done"}).encode('utf-8'))
#         except Exception:
#             pass


# async def send_sentence_to_livekit(text_chunk: str):
#     cleaned_text = text_chunk.strip()
#     if not cleaned_text:
#         return

#     try:
#         await room.local_participant.publish_data(json.dumps({"type": "speaking"}).encode('utf-8'))
#         pcm_bytes, sample_rate = await kokoro_tts.generate(cleaned_text)

#         if not pcm_bytes:
#             return
        
#         await audio_playback_queue.put((pcm_bytes, sample_rate))

#     except asyncio.CancelledError:
#         raise
#     except Exception as e:
#         logger.error(f"TTS generation exception: {e}")


# async def playback_pump_loop():
#     global ai_audio_source, is_playing
#     while True:
#         try:
#             payload = await audio_playback_queue.get()
#             if payload is None:
#                 continue

#             is_playing = True  
#             pcm_bytes, sample_rate = payload
            
#             frame_duration_ms = 20
#             bytes_per_sample = 2
#             samples_per_frame = int(sample_rate * (frame_duration_ms / 1000.0))
#             chunk_size = samples_per_frame * bytes_per_sample

#             for i in range(0, len(pcm_bytes), chunk_size):
#                 # If an interrupt changed this flag, abort the audio playback instantly
#                 if not is_playing:
#                     logger.info("Playback aborted mid-sentence.")
#                     break 

#                 chunk = pcm_bytes[i:i + chunk_size]
#                 frame = rtc.AudioFrame(
#                     data=chunk,
#                     sample_rate=sample_rate,
#                     num_channels=1,
#                     samples_per_channel=len(chunk) // bytes_per_sample
#                 )
                
#                 if ai_audio_source:
#                     await ai_audio_source.capture_frame(frame)
                
#                 await asyncio.sleep(0.015)

#             audio_playback_queue.task_done()
            
#             if audio_playback_queue.empty():
#                 is_playing = False

#         except Exception as e:
#             logger.error(f"Playback worker error: {e}")
#             is_playing = False


# @app.on_event("startup")
# async def startup_event():
#     global worker_task, warmup_task, playback_task, kokoro_warmup_task
#     worker_task = asyncio.create_task(livekit_worker())
#     warmup_task = asyncio.create_task(groq_stt.warm_up())
    
#     # Pre-load Kokoro into VRAM so the first turn has 0 latency
#     kokoro_warmup_task = asyncio.create_task(kokoro_tts.initialize())
    
#     playback_task = asyncio.create_task(playback_pump_loop()) 


# @app.on_event("shutdown")
# async def shutdown_event():
#     global room
#     _reset_playback_state()
#     if room:
#         await room.disconnect()






import os
import re

# --- Windows CUDA Dependency Directory Setup ---
try:
    os.add_dll_directory(r"C:\tools\cudnn-9\bin")
except Exception:
    pass

try:
    import torch
    torch_lib_path = os.path.join(os.path.dirname(torch.__file__), 'lib')
    os.add_dll_directory(torch_lib_path)
except Exception:
    pass

# Force ONNX to utilize the hardware-accelerated GPU execution provider
os.environ["ONNX_PROVIDER"] = "CUDAExecutionProvider"
# -----------------------------------------------

import json
import time
import asyncio
import logging
import numpy as np
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from livekit import api, rtc
from dotenv import load_dotenv

load_dotenv()

# Configure unified logging layout
logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(name)s - %(message)s")
logger = logging.getLogger("WebRTCWorker")

from services.groq_stt import groq_stt
from services.llm import llm
from kokoro_tts import kokoro_tts

os.environ["LIVEKIT_API_KEY"] = "devkey"
os.environ["LIVEKIT_API_SECRET"] = "secret"
LIVEKIT_URL = "ws://localhost:7880"

app = FastAPI()
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_credentials=True, allow_methods=["*"], allow_headers=["*"],
)

# --- Global Orchestration State ---
room = None
ai_audio_source = None
user_audio_buffer = bytearray()
user_sample_rate = 48000

worker_task = None
warmup_task = None
kokoro_warmup_task = None

# --- Audio Playback Queue ---
audio_playback_queue = asyncio.Queue()
playback_task = None
is_playing = False  

# --- State Flags & Task Tracking ---
is_processing = False
current_turn_task = None 


class TokenRequest(BaseModel):
    participant_name: str


@app.post("/get_token")
async def get_token(req: TokenRequest):
    token = api.AccessToken(os.getenv("LIVEKIT_API_KEY"), os.getenv("LIVEKIT_API_SECRET")) \
        .with_identity(req.participant_name) \
        .with_grants(api.VideoGrants(room_join=True, room="voice-assistant-room"))
    return {"token": token.to_jwt()}


async def livekit_worker():
    global room, ai_audio_source
    try:
        room = rtc.Room()
        
        # --- FIXED: Upgraded AudioSource to 48kHz ---
        # Matches the high-fidelity output delivered by the updated Kokoro service
        ai_audio_source = rtc.AudioSource(48000, 1)

        @room.on("track_subscribed")
        def on_track_subscribed(track: rtc.Track, publication: rtc.RemoteTrackPublication, participant: rtc.RemoteParticipant, *args, **kwargs):
            if track.kind == rtc.TrackKind.KIND_AUDIO:
                asyncio.create_task(process_user_audio(track))

        @room.on("data_received")
        def on_data_received(data_packet, *args, **kwargs):
            global user_audio_buffer, current_turn_task, is_processing
            try:
                raw_data = data_packet if isinstance(data_packet, bytes) else data_packet.data
                msg = json.loads(raw_data.decode('utf-8'))

                if msg.get("type") == "end":
                    logger.info("Received explicit 'end' command from UI.")
                    if current_turn_task and not current_turn_task.done():
                        current_turn_task.cancel()
                    current_turn_task = asyncio.create_task(process_turn())

                elif msg.get("type") == "interrupt":
                    logger.info("Received explicit 'interrupt' command from UI.")
                    
                    if current_turn_task and not current_turn_task.done():
                        current_turn_task.cancel()
                        
                    _reset_playback_state()
                    user_audio_buffer.clear()
                    is_processing = False  # Instantly free the mic for the next turn
            except Exception:
                pass

        server_token = api.AccessToken("devkey", "secret").with_identity("ai-backend").with_grants(api.VideoGrants(room_join=True, room="voice-assistant-room")).to_jwt()
        await room.connect(LIVEKIT_URL, server_token)
        logger.info("Successfully joined WebRTC room.")

        ai_track = rtc.LocalAudioTrack.create_audio_track("ai-voice", ai_audio_source)
        await room.local_participant.publish_track(ai_track)

    except Exception as e:
        logger.error(f"Critical Worker Error: {e}")


def _reset_playback_state():
    """Clears the playback queue instantly."""
    global is_playing
    is_playing = False # Tells the playback loop to abort its current audio chunk
    while not audio_playback_queue.empty():
        try:
            audio_playback_queue.get_nowait()
        except asyncio.QueueEmpty:
            break


async def process_user_audio(track: rtc.Track):
    """Records audio strictly when the AI isn't processing or speaking."""
    global user_audio_buffer, user_sample_rate, is_processing
    audio_stream = rtc.AudioStream(track)

    async for event in audio_stream:
        if is_processing:
            continue

        frame_bytes = event.frame.data
        user_sample_rate = event.frame.sample_rate

        samples = np.frombuffer(bytes(frame_bytes), dtype=np.int16)
        if np.any(samples): 
            user_audio_buffer.extend(frame_bytes)


async def process_turn():
    global user_audio_buffer, user_sample_rate, is_processing

    is_processing = True

    try:
        if not user_audio_buffer:
            logger.warning("Buffer empty on turn end, skipping.")
            return

        try:
            ui_signal = json.dumps({"type": "transcript"}).encode('utf-8')
            await room.local_participant.publish_data(ui_signal)
        except Exception:
            pass

        audio_bytes = bytearray(user_audio_buffer)
        user_audio_buffer.clear()

        stt_start = time.time()
        transcript = await groq_stt.transcribe(audio_bytes, user_sample_rate)
        logger.info(f"⏱️ STT Time: {time.time() - stt_start:.2f}s | Transcript: '{transcript}'")

        if not transcript:
            return

        history = [
            {
                "role": "system",
                "content": (
                    "You are a helpful, conversational voice assistant. "
                    "Keep your responses natural, engaging, and brief. "
                    "Do not use markdown, bolding, or special characters."
                )
            },
            {"role": "user", "content": transcript}
        ]
        
        sentence_buffer = ""
        is_first_chunk = True
        llm_start = time.time()

        async for token in llm.generate_stream(history):
            # Yield control. If the user interrupts, it natively raises CancelledError
            await asyncio.sleep(0) 

            if token:
                sentence_buffer += token

                if is_first_chunk:
                    words = sentence_buffer.split()
                    # Trigger aggressively on the first few words to lower latency
                    if len(words) >= 2 or any(p in token for p in [".", "!", "?", "\n", ","]):
                        logger.info(f"⏱️ LLM -> TTS Trigger Time: {time.time() - llm_start:.2f}s")
                        await send_sentence_to_livekit(sentence_buffer)
                        sentence_buffer = ""
                        is_first_chunk = False
                        continue

                if any(punctuation in token for punctuation in [".", "!", "?", "\n"]):
                    sentences = re.split(r'(?<=[.!?\n])\s+', sentence_buffer)
                    for sentence in sentences[:-1]:
                        await send_sentence_to_livekit(sentence)
                    sentence_buffer = sentences[-1]

        if sentence_buffer.strip():
            await send_sentence_to_livekit(sentence_buffer)

        # Keep processing locked until the audio queue finishes playing
        while not audio_playback_queue.empty() or is_playing:
            await asyncio.sleep(0.1)

    except asyncio.CancelledError:
        logger.info("Process turn was explicitly cancelled via user interrupt.")
        _reset_playback_state()
        raise 
    except Exception as e:
        logger.error(f"AI Pipeline failed: {e}")
        try:
            await room.local_participant.publish_data(json.dumps({"type": "error"}).encode('utf-8'))
        except Exception:
            pass
    finally:
        is_processing = False
        try:
            await room.local_participant.publish_data(json.dumps({"type": "done"}).encode('utf-8'))
        except Exception:
            pass


async def send_sentence_to_livekit(text_chunk: str):
    # 1. Strip standard whitespace
    cleaned_text = text_chunk.strip()
    
    # --- THE FIX: Markdown TTS Sanitation ---
    # Removes asterisks, bolding, hashes, and leading list dashes
    # so the TTS engine reads it naturally instead of saying "asterisk"
    cleaned_text = re.sub(r'[*#_~`]', '', cleaned_text)          # Strip all inline markdown (e.g., **bold**, *italic*)
    cleaned_text = re.sub(r'^[-+]\s+', '', cleaned_text)         # Strip leading dashes/plus signs for lists
    cleaned_text = re.sub(r'\n[-+]\s+', '\n', cleaned_text)      # Strip dashes on new lines
    
    # 2. Final trim in case the regex left hanging spaces
    cleaned_text = cleaned_text.strip()

    if not cleaned_text:
        return

    try:
        await room.local_participant.publish_data(json.dumps({"type": "speaking"}).encode('utf-8'))
        
        # Passes clean, punctuation-free text down to the service module
        pcm_bytes, sample_rate = await kokoro_tts.generate(cleaned_text)

        if not pcm_bytes:
            return
        
        await audio_playback_queue.put((pcm_bytes, sample_rate))

    except asyncio.CancelledError:
        raise
    except Exception as e:
        logger.error(f"TTS generation exception: {e}")


async def playback_pump_loop():
    global ai_audio_source, is_playing
    while True:
        try:
            payload = await audio_playback_queue.get()
            if payload is None:
                continue

            is_playing = True  
            pcm_bytes, sample_rate = payload
            
            frame_duration_ms = 20
            bytes_per_sample = 2
            samples_per_frame = int(sample_rate * (frame_duration_ms / 1000.0))
            chunk_size = samples_per_frame * bytes_per_sample

            # --- FIX 1: Drift Compensation Tracking ---
            start_time = time.perf_counter()
            frames_sent = 0
            
            # Pre-buffer a 40ms cushion to survive Windows sleep inaccuracies 
            cushion_time = 0.040 

            for i in range(0, len(pcm_bytes), chunk_size):
                if not is_playing:
                    logger.info("Playback aborted mid-sentence.")
                    break 

                chunk = pcm_bytes[i:i + chunk_size]
                
                # --- FIX 2: Zero-Pad the Final Frame ---
                # The WebRTC Opus encoder mandates strict 20ms frames. 
                # Sending a partial frame at the end of a sentence causes pops/clicks.
                if len(chunk) < chunk_size:
                    chunk += b'\x00' * (chunk_size - len(chunk))
                
                frame = rtc.AudioFrame(
                    data=chunk,
                    sample_rate=sample_rate,
                    num_channels=1,
                    samples_per_channel=samples_per_frame
                )
                
                if ai_audio_source:
                    await ai_audio_source.capture_frame(frame)
                
                frames_sent += samples_per_frame
                
                # --- FIX 3: Precision Sleep Pacing ---
                # Instead of blindly sleeping 15ms, we calculate exactly where the 
                # audio track should be in real-time and only sleep the difference.
                elapsed_time = time.perf_counter() - start_time
                target_time = (frames_sent / sample_rate) - cushion_time
                sleep_duration = target_time - elapsed_time
                
                if sleep_duration > 0:
                    await asyncio.sleep(sleep_duration)
                else:
                    # If we fall behind the clock, yield control without sleeping
                    # so we don't lock up the async event loop
                    await asyncio.sleep(0)

            audio_playback_queue.task_done()
            
            if audio_playback_queue.empty():
                is_playing = False

        except Exception as e:
            logger.error(f"Playback worker error: {e}")
            is_playing = False


@app.on_event("startup")
async def startup_event():
    global worker_task, warmup_task, playback_task, kokoro_warmup_task
    worker_task = asyncio.create_task(livekit_worker())
    warmup_task = asyncio.create_task(groq_stt.warm_up())
    
    # Pre-load Kokoro into VRAM so the first turn has 0 latency
    kokoro_warmup_task = asyncio.create_task(kokoro_tts.initialize())
    
    playback_task = asyncio.create_task(playback_pump_loop()) 


@app.on_event("shutdown")
async def shutdown_event():
    global room
    _reset_playback_state()
    if room:
        await room.disconnect()