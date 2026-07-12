# Wiseman - Conversational AI Platform

## Overview
Wiseman is an advanced conversational AI platform engineered to manage complex natural language processing pipelines, cross-lingual translations, and real-time multimodal interactions. Built with a focus on high-performance data streaming and optimized inference, the system utilizes a high-throughput Python backend to minimize latency during dynamic text generation, language translation, and bidirectional audio communication.

## Core Features
* End-to-end natural language processing pipeline for dynamic text-to-text generation.
* Real-time speech-to-speech AI assistant designed for seamless voice-driven interactions.
* Advanced translation pipeline supporting seamless text transformations across 9 language dialects.
* Dedicated speech synthesis architecture optimized for ultra-low latency audio processing with hardware-dependent execution paths.
* Continuous data streaming architecture ensuring high-fidelity audio transmission with minimal latency.

## Supported Languages
The translation and speech pipelines natively support the following locales:
* English (US) / English (UK)
* Hindi
* Spanish
* French
* Italian
* Japanese
* Mandarin
* Portuguese

## Architecture and Technical Stack
* Backend API & Routing: FastAPI (Python) optimized for asynchronous request handling and minimal execution latency.
* Translation Engine: Groq-powered processing for high-throughput, multi-dialect translation.
* Speech Synthesis (TTS): Kokoro engine configured for GPU acceleration with seamless automated CPU fallback mechanisms.
* Real-time Data Streaming: WebSockets and WebRTC for low-latency audio transmission.
* Core Domains: Large Language Models, Natural Language Processing, Multimodal AI Inference.

## System Flow
The platform architecture revolves around an efficient data pipeline that ingests user input via text or real-time audio streams. WebRTC and WebSockets maintain a persistent, low-latency connection layer backed by an asynchronous FastAPI server. 

Text inputs requiring translation are routed through the translation pipeline to handle cross-lingual adjustments. For audio interactions, the system leverages hardware-accelerated processing via the speech synthesis engine to output high-fidelity multilingual audio, creating a continuous and highly responsive conversational loop.

## Setup and Installation
* Clone the repository to your local environment.
* Install the necessary Python backend dependencies and frontend package modules.
* Configure your environment variables for server routing, port allocation, and required API credentials.
* Ensure your local system environment is configured for GPU execution (CUDA/ROCm) to enable accelerated speech synthesis, or allow the system to default to CPU processing.
* Initialize the FastAPI server and the frontend client to begin live data streaming and AI inference.

## License
This project is for educational and portfolio purposes.