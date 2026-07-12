class PCMRecorderProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this.isStreaming = false;

        // Accumulate audio into larger chunks (4096 samples = ~90ms of audio)
        // This drops WebSocket messages from 344/sec to just 11/sec!
        this.bufferSize = 4096;
        this.buffer = new Float32Array(this.bufferSize);
        this.bytesWritten = 0;

        this.port.onmessage = (event) => {
            const { command } = event.data;
            if (command === "start") {
                this.isStreaming = true;
            }
            else if (command === "stop") {
                this.isStreaming = false;
                this.flush(); // Send whatever is left immediately
            }
            else if (command === "flush") {
                this.flush();
            }
        };
    }

    flush() {
        if (this.bytesWritten > 0) {
            // Slice out only the filled portion of the buffer
            const chunk = this.buffer.slice(0, this.bytesWritten);
            this.port.postMessage(chunk);
            this.bytesWritten = 0; // Reset counter for the next chunk
        }
    }

    process(inputs) {
        if (!this.isStreaming) {
            return true;
        }

        const input = inputs[0];
        if (input && input[0] && input[0].length > 0) {
            const channelData = input[0];

            // Push incoming samples into our chunk buffer
            for (let i = 0; i < channelData.length; i++) {
                this.buffer[this.bytesWritten++] = channelData[i];

                // When the chunk is full, send it to the main thread
                if (this.bytesWritten >= this.bufferSize) {
                    this.flush();
                }
            }
        }
        return true;
    }
}

registerProcessor("pcm-recorder", PCMRecorderProcessor);