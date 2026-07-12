import { useEffect, useRef, useState, useCallback } from "react";
import * as THREE from "three";
import {
    LiveKitRoom,
    RoomAudioRenderer,
    useLocalParticipant,
    useRoomContext
} from "@livekit/components-react";
import { RoomEvent } from "livekit-client";
import "./VoiceAssistant.css";

const VERTEX_SHADER = `
uniform float uTime;
uniform float uAmplitude;
uniform float uBass;
uniform float uTreble;

varying vec3 vNormal;
varying float vDisplacement;

vec3 mod289(vec3 x){ return x - floor(x * (1.0/289.0)) * 289.0; }
vec4 mod289(vec4 x){ return x - floor(x * (1.0/289.0)) * 289.0; }
vec4 permute(vec4 x){ return mod289(((x*34.0)+1.0)*x); }
vec4 taylorInvSqrt(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v){
  const vec2 C = vec2(1.0/6.0, 1.0/3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
             i.z + vec4(0.0, i1.z, i2.z, 1.0))
           + i.y + vec4(0.0, i1.y, i2.y, 1.0))
           + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0)*2.0 + 1.0;
  vec4 s1 = floor(b1)*2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}

void main() {
  vNormal = normalize(normalMatrix * normal);
  float slow = uTime * 0.3;
  float noiseFreq = 1.6 + uTreble * 2.0;
  float n = snoise(position * noiseFreq + slow);
  float displacement = n * (0.12 + uAmplitude * 0.9) + uBass * 0.25;
  vDisplacement = displacement;
  vec3 newPosition = position + normal * displacement;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(newPosition, 1.0);
}
`;

const FRAGMENT_SHADER = `
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uAmplitude;

varying vec3 vNormal;
varying float vDisplacement;

void main() {
  vec3 viewDir = normalize(cameraPosition);
  float fresnel = pow(1.0 - abs(dot(vNormal, viewDir)), 2.5);
  vec3 baseColor = mix(uColorA, uColorB, clamp(vDisplacement * 1.5 + 0.5, 0.0, 1.0));
  vec3 glow = baseColor * (0.6 + uAmplitude * 1.8) * fresnel;
  vec3 color = baseColor * 0.55 + glow;
  gl_FragColor = vec4(color, 1.0);
}
`;

const LIVEKIT_URL = "ws://127.0.0.1:7880";
const CAPTION_THROTTLE_MS = 80;

export default function VoiceAssistant(props) {
    const [token, setToken] = useState(null);
    const [error, setError] = useState(null);

    useEffect(() => {
        fetch('http://localhost:3031/get_token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ participant_name: 'user-react' })
        })
            .then(res => res.json())
            .then(data => setToken(data.token))
            .catch(err => setError("Failed to connect to AI Core."));
    }, []);

    if (error) return <div className="voice-assistant-overlay text-white">{error}</div>;
    if (!token) return <div className="voice-assistant-overlay text-white">Booting Neural Link…</div>;

    return (
        <LiveKitRoom
            video={false}
            audio={false} // Starts false to respect your Tap-to-Talk design
            token={token}
            serverUrl={LIVEKIT_URL}
            connect={true}
        >
            <RoomAudioRenderer />
            <VoiceAssistantInner {...props} />
        </LiveKitRoom>
    );
}

// ------------------------------------------------------------------
// State machine — 100% tap-driven, nothing transitions on its own
// ------------------------------------------------------------------
function VoiceAssistantInner({ onClose }) {
    const containerRef = useRef(null);
    const [phase, setPhaseState] = useState("idle");
    const phaseRef = useRef("idle");

    const setPhase = useCallback((p) => {
        phaseRef.current = p;
        setPhaseState(p);
    }, []);

    const [captionText, setCaptionText] = useState("");
    const lastCaptionUpdateRef = useRef(0);
    const captionThrottleTimerRef = useRef(null);

    const updateCaptionThrottled = useCallback((text) => {
        const now = performance.now();
        const elapsed = now - lastCaptionUpdateRef.current;
        if (captionThrottleTimerRef.current) {
            clearTimeout(captionThrottleTimerRef.current);
            captionThrottleTimerRef.current = null;
        }
        if (elapsed >= CAPTION_THROTTLE_MS) {
            lastCaptionUpdateRef.current = now;
            setCaptionText(text);
        } else {
            captionThrottleTimerRef.current = setTimeout(() => {
                lastCaptionUpdateRef.current = performance.now();
                setCaptionText(text);
                captionThrottleTimerRef.current = null;
            }, CAPTION_THROTTLE_MS - elapsed);
        }
    }, []);

    const setCaptionImmediate = useCallback((text) => {
        if (captionThrottleTimerRef.current) {
            clearTimeout(captionThrottleTimerRef.current);
            captionThrottleTimerRef.current = null;
        }
        lastCaptionUpdateRef.current = performance.now();
        setCaptionText(text);
    }, []);

    const room = useRoomContext();
    const { localParticipant } = useLocalParticipant();

    const analyserRef = useRef(null);
    const dataArrayRef = useRef(null);
    const micRafRef = useRef(null);
    const smoothedRef = useRef({ amp: 0, bass: 0, treble: 0 });
    const audioContextRef = useRef(null);

    // --- ORB CLICK / STATE MACHINE ---
    const handleOrbClick = useCallback(async () => {
        const currentPhase = phaseRef.current;

        if (currentPhase === "idle") {
            setPhase("listening");
            setCaptionImmediate("");

            if (audioContextRef.current?.state === "suspended") {
                await audioContextRef.current.resume();
            }

            // Tell LiveKit to turn on the mic natively
            if (localParticipant) {
                await localParticipant.setMicrophoneEnabled(true);
            }

            // Wire visualizer to LiveKit's stream
            startVisualizer();
        }
        else if (currentPhase === "listening") {
            setPhase("thinking");
            if (localParticipant) await localParticipant.setMicrophoneEnabled(false);
            stopVisualizer();

            const payload = JSON.stringify({ type: "end" });
            const encodedData = new TextEncoder().encode(payload);
            await room.localParticipant.publishData(encodedData, { reliable: true });
        }
        else if (currentPhase === "speaking") {
            setPhase("idle");
            setCaptionImmediate("");

            const payload = JSON.stringify({ type: "interrupt" });
            const encodedData = new TextEncoder().encode(payload);
            await room.localParticipant.publishData(encodedData, { reliable: true });
        }
    }, [localParticipant, room, setPhase, setCaptionImmediate]);

    const handleOrbClickRef = useRef(handleOrbClick);
    useEffect(() => {
        handleOrbClickRef.current = handleOrbClick;
    }, [handleOrbClick]);

    // --- THREE.JS ORB SETUP ---
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;
        const width = container.clientWidth;
        const height = container.clientHeight;

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
        camera.position.z = 4.2;

        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.setSize(width, height);
        container.appendChild(renderer.domElement);

        const geometry = new THREE.IcosahedronGeometry(1.2, 64);
        const material = new THREE.ShaderMaterial({
            vertexShader: VERTEX_SHADER,
            fragmentShader: FRAGMENT_SHADER,
            uniforms: {
                uTime: { value: 0 },
                uAmplitude: { value: 0 },
                uBass: { value: 0 },
                uTreble: { value: 0 },
                uColorA: { value: new THREE.Color("#d4a373") },
                uColorB: { value: new THREE.Color("#fff3e0") },
            },
        });
        const orb = new THREE.Mesh(geometry, material);
        scene.add(orb);

        const glowGeo = new THREE.IcosahedronGeometry(1.55, 32);
        const glowMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color("#d4a373"),
            transparent: true,
            opacity: 0.12,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
        });
        const glow = new THREE.Mesh(glowGeo, glowMat);
        scene.add(glow);
        scene.add(new THREE.AmbientLight(0xffffff, 0.4));

        const raycaster = new THREE.Raycaster();
        const mouse = new THREE.Vector2();

        const getMousePos = (event) => {
            const rect = renderer.domElement.getBoundingClientRect();
            mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
            mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        };

        const onPointerDown = (event) => {
            getMousePos(event);
            raycaster.setFromCamera(mouse, camera);
            const intersects = raycaster.intersectObject(orb);
            if (intersects.length > 0) {
                handleOrbClickRef.current();
            }
        };

        const onPointerMove = (event) => {
            getMousePos(event);
            raycaster.setFromCamera(mouse, camera);
            const intersects = raycaster.intersectObject(orb);
            if (intersects.length > 0 && ["idle", "listening", "speaking"].includes(phaseRef.current)) {
                renderer.domElement.style.cursor = "pointer";
            } else {
                renderer.domElement.style.cursor = "default";
            }
        };

        renderer.domElement.addEventListener('pointerdown', onPointerDown);
        renderer.domElement.addEventListener('pointermove', onPointerMove);

        const clock = new THREE.Clock();
        let frameId;

        const animate = () => {
            frameId = requestAnimationFrame(animate);
            const t = clock.getElapsedTime();
            const s = smoothedRef.current;

            material.uniforms.uTime.value = t;
            material.uniforms.uAmplitude.value = s.amp;
            material.uniforms.uBass.value = s.bass;
            material.uniforms.uTreble.value = s.treble;

            const targetScale = 1 + s.amp * 0.35;
            glow.scale.setScalar(THREE.MathUtils.lerp(glow.scale.x, targetScale, 0.15));
            glowMat.opacity = 0.1 + s.amp * 0.35;

            renderer.render(scene, camera);
        };
        animate();

        const handleResize = () => {
            const w = container.clientWidth;
            const h = container.clientHeight;
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            renderer.setSize(w, h);
        };
        window.addEventListener("resize", handleResize);

        return () => {
            window.removeEventListener("resize", handleResize);
            renderer.domElement.removeEventListener('pointerdown', onPointerDown);
            renderer.domElement.removeEventListener('pointermove', onPointerMove);
            cancelAnimationFrame(frameId);
            renderer.dispose();
            geometry.dispose();
            material.dispose();
            glowGeo.dispose();
            glowMat.dispose();
            if (container.contains(renderer.domElement)) {
                container.removeChild(renderer.domElement);
            }
        };
    }, []);

    // --- LIVEKIT DATACHANNEL LISTENER ---
    useEffect(() => {
        const handleDataReceived = async (payload) => {
            try {
                const str = new TextDecoder().decode(payload);
                const msg = JSON.parse(str);

                if (msg.type === "interim_transcript") {
                    updateCaptionThrottled(msg.text || "");
                }
                else if (msg.type === "transcript") {
                    setCaptionImmediate("");
                }
                else if (msg.type === "speaking") {
                    setPhase("speaking");
                }
                else if (msg.type === "done" || msg.type === "interrupted" || msg.type === "error") {
                    setPhase("idle");
                    if (localParticipant) {
                        await localParticipant.setMicrophoneEnabled(false);
                        stopVisualizer();
                    }
                }
            } catch (err) {
                // Ignore parsing errors
            }
        };

        room.on(RoomEvent.DataReceived, handleDataReceived);

        return () => {
            room.off(RoomEvent.DataReceived, handleDataReceived);
        };
    }, [room, setPhase, localParticipant, updateCaptionThrottled, setCaptionImmediate]);

    // --- LOCAL AUDIO VISUALIZER (WIRED DIRECTLY TO LIVEKIT) ---
    const startVisualizer = () => {
        try {
            const audioTracks = Array.from(localParticipant.audioTrackPublications.values());
            if (audioTracks.length === 0 || !audioTracks[0].audioTrack) {
                console.warn("LiveKit mic track not found. Visualizer may not start immediately.");
                return;
            }

            const mediaStreamTrack = audioTracks[0].audioTrack.mediaStreamTrack;
            const stream = new MediaStream([mediaStreamTrack]);

            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            audioContextRef.current = ctx;

            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 512;
            analyser.smoothingTimeConstant = 0.8;

            source.connect(analyser);
            analyserRef.current = analyser;
            dataArrayRef.current = new Uint8Array(analyser.frequencyBinCount);

            const tick = () => {
                if (!analyserRef.current) return;
                analyserRef.current.getByteFrequencyData(dataArrayRef.current);
                const data = dataArrayRef.current;

                let amp = 0, bass = 0, treble = 0;

                if (phaseRef.current === "listening") {
                    const bassEnd = Math.floor(data.length * 0.15);
                    const trebleStart = Math.floor(data.length * 0.6);

                    let bassSum = 0, midSum = 0, trebleSum = 0;
                    for (let i = 0; i < bassEnd; i++) bassSum += data[i];
                    for (let i = bassEnd; i < trebleStart; i++) midSum += data[i];
                    for (let i = trebleStart; i < data.length; i++) trebleSum += data[i];

                    bass = bassSum / (bassEnd * 255);
                    const mid = midSum / ((trebleStart - bassEnd) * 255);
                    treble = trebleSum / ((data.length - trebleStart) * 255);
                    amp = bass * 0.5 + mid * 0.35 + treble * 0.15;
                }

                const s = smoothedRef.current;
                s.amp = THREE.MathUtils.lerp(s.amp, amp, 0.25);
                s.bass = THREE.MathUtils.lerp(s.bass, bass, 0.25);
                s.treble = THREE.MathUtils.lerp(s.treble, treble, 0.25);

                micRafRef.current = requestAnimationFrame(tick);
            };
            tick();

        } catch (err) {
            console.error("Failed to connect visualizer to LiveKit track:", err);
        }
    };

    const stopVisualizer = () => {
        if (micRafRef.current) cancelAnimationFrame(micRafRef.current);
        if (audioContextRef.current) {
            audioContextRef.current.close().catch(() => { });
            audioContextRef.current = null;
        }
        analyserRef.current = null;
        smoothedRef.current = { amp: 0, bass: 0, treble: 0 };
    };

    const handleClose = useCallback(() => onClose?.(), [onClose]);

    const statusText = phase === "idle"
        ? "Tap the orb to speak"
        : phase === "thinking"
            ? "Thinking…"
            : phase === "speaking"
                ? "Speaking… (Tap orb to interrupt)"
                : captionText
                    ? captionText
                    : "Listening… (Tap orb to send)";

    return (
        <div className="voice-assistant-overlay">
            <button className="voice-close-btn" onClick={handleClose} title="Close">
                <i className="fa-solid fa-xmark"></i>
            </button>
            <div
                className="voice-orb-canvas"
                ref={containerRef}
            />
            <div className="voice-status">{statusText}</div>
        </div>
    );
}