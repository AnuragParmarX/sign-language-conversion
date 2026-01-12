const videoElement = document.getElementById('inputVideo');
const canvasElement = document.getElementById('outputCanvas');
const canvasCtx = canvasElement.getContext('2d');
const gestureOutput = document.getElementById('gestureOutput');
const sentenceOutput = document.getElementById('sentenceOutput');
const apiKeyInput = document.getElementById('apiKeyInput');
const startBtn = document.getElementById('startBtn');
const speakBtn = document.getElementById('speakBtn');
const autoSpeakCheckbox = document.getElementById('autoSpeak');
const loadingSpinner = document.getElementById('loadingSpinner');

let camera;
let lastGesture = "";
let lastGestureTime = 0;
let gestureHoldStartTime = 0;
let currentGestureWord = "";

// Throttle for API calls (avoid spamming Gemini)
const GESTURE_HOLD_DURATION = 1000; // ms to hold a gesture to trigger
const SPEECH_COOLDOWN = 3000; // ms

// --- MediaPipe Setup ---
const hands = new Hands({locateFile: (file) => {
    return `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`;
}});

hands.setOptions({
    maxNumHands: 1,
    modelComplexity: 1,
    minDetectionConfidence: 0.5,
    minTrackingConfidence: 0.5
});

hands.onResults(onResults);

// --- Camera Control ---
startBtn.addEventListener('click', () => {
    if (camera) return;
    
    // UI Updates
    startBtn.textContent = 'Starting...';
    startBtn.disabled = true;
    loadingSpinner.style.display = 'block';

    camera = new Camera(videoElement, {
        onFrame: async () => {
            await hands.send({image: videoElement});
        },
        width: 1280,
        height: 720
    });
    camera.start().then(() => {
        loadingSpinner.style.display = 'none';
        startBtn.textContent = 'Camera Active';
    });
});

// --- Gesture Logic ---
function onResults(results) {
    canvasCtx.save();
    canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);
    
    // Draw landmarks
    if (results.multiHandLandmarks) {
        for (const landmarks of results.multiHandLandmarks) {
            drawConnectors(canvasCtx, landmarks, HAND_CONNECTIONS,
                           {color: '#00FF00', lineWidth: 5});
            drawLandmarks(canvasCtx, landmarks, {color: '#FF0000', lineWidth: 2});
            
            detectGesture(landmarks);
        }
    }
    canvasCtx.restore();
}

function detectGesture(landmarks) {
    const fingerState = getFingerState(landmarks);
    
    let gesture = "Unknown";
    
    // Count extended fingers (excluding thumb for easier generic counts, but needed for specific logic)
    const extendedCount = fingerState.slice(1).filter(Boolean).length;
    const thumbExtended = fingerState[0];

    // Logic Tree
    if (extendedCount === 0 && !thumbExtended) {
        gesture = "No"; // Fist
    } else if (extendedCount === 4 && thumbExtended) {
        gesture = "Hello"; // Open Palm
    } else if (extendedCount === 4 && !thumbExtended) {
        gesture = "Help"; // 4 fingers (Thumb curled) - distinct from Hello
    } else if (extendedCount === 2 && fingerState[1] && fingerState[2]) {
        gesture = "Thank You"; // Victory / Peace
    } else if (extendedCount === 0 && thumbExtended) {
        gesture = "Yes"; // Thumbs up
    }
    
    updateGestureState(gesture);
}

// 0: Thumb, 1: Index, 2: Middle, 3: Ring, 4: Pinky
function getFingerState(landmarks) {
    const state = [false, false, false, false, false];
    
    // Thumb: Compare tip x to IP x (simple check, assumes right hand/orientation)
    // Better check: Is thumb tip farther from wrist than thumb MCP?
    // And is logic consistent for L/R hands?
    // Let's use simple Y check relative to other fingers for "Thumbs Up" context.
    // Actually, "Thumbs Up" is vertical. Thumb Tip y < Thumb IP y.
    
    // Standard Finger Extension Check (Tip Y < PIP Y) - assumes hand is pointing UP
    // Note: Y coordinates go DOWN in computer vision (0 at top).
    // So "Highest" means Lowest Y value.
    
    // Pseudo-orientation independent check (distance from wrist):
    // If Tip distance to Wrist > PIP distance to wrist => Extended.
    const wrist = landmarks[0];
    
    function isExtended(tipIdx, pipIdx) {
        const tip = landmarks[tipIdx];
        const pip = landmarks[pipIdx];
        return distance(tip, wrist) > distance(pip, wrist) * 1.1; // 1.1 scale for robustness
    }
    
    // Thumb (4, 2), Index (8, 6), Middle (12, 10), Ring (16, 14), Pinky (20, 18)
    state[0] = isExtended(4, 2);
    state[1] = isExtended(8, 6);
    state[2] = isExtended(12, 10);
    state[3] = isExtended(16, 14);
    state[4] = isExtended(20, 18);
    
    // Special check for Thumbs Up (Thumb is pointing UP, others curled)
    // If all fingers 1-4 are curled, and thumb is extended...
    // But isExtended based on distance works for thumbs up too usually.
    
    return state;
}

function distance(p1, p2) {
    return Math.sqrt(Math.pow(p1.x - p2.x, 2) + Math.pow(p1.y - p2.y, 2));
}

// --- State Management ---
function updateGestureState(gesture) {
    if (gesture === "Unknown") return;

    const now = Date.now();

    if (gesture === lastGesture) {
        if (now - gestureHoldStartTime > GESTURE_HOLD_DURATION) {
            // Valid gesture hold
            if (currentGestureWord !== gesture) {
                currentGestureWord = gesture;
                gestureOutput.innerText = gesture;
                triggerGemini(gesture);
            }
        }
    } else {
        lastGesture = gesture;
        gestureHoldStartTime = now;
    }
}

// --- Integration ---
async function triggerGemini(word) {
    const apiKey = apiKeyInput.value.trim();
    if (!apiKey) {
        sentenceOutput.innerText = "Error: Please enter API Key";
        return;
    }

    if (!word) return;

    sentenceOutput.innerText = "Generating...";
    
    try {
        const prompt = `Convert the sign language meaning "${word}" into a natural, short, polite spoken sentence for conversation. Example: 'No' -> 'No, I don't think so.' or 'No, thank you.' 'Hello' -> 'Hello! How can I help you?'. keep it brief.`;
        
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-pro:generateContent?key=${apiKey}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                contents: [{
                    parts: [{
                        text: prompt
                    }]
                }]
            })
        });

        const data = await response.json();
        const sentence = data.candidates?.[0]?.content?.parts?.[0]?.text || "Could not generate.";
        
        sentenceOutput.innerText = sentence;
        
        if (autoSpeakCheckbox.checked) {
            speak(sentence);
        }
        
    } catch (e) {
        console.error(e);
        sentenceOutput.innerText = "Error connecting to Gemini.";
    }
}

// --- TTS ---
function speak(text) {
    if (!window.speechSynthesis) return;
    
    // Cancel current speech
    window.speechSynthesis.cancel();
    
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.volume = 1;
    utterance.rate = 1;
    utterance.pitch = 1;
    
    window.speechSynthesis.speak(utterance);
}

speakBtn.addEventListener('click', () => {
    const text = sentenceOutput.innerText;
    if (text && text !== "..." && text !== "Generating...") {
        speak(text);
    }
});

// Canvas sizing
window.addEventListener('resize', () => {
    canvasElement.width = videoElement.videoWidth;
    canvasElement.height = videoElement.videoHeight;
});
videoElement.addEventListener('loadeddata', () => {
    canvasElement.width = videoElement.videoWidth;
    canvasElement.height = videoElement.videoHeight;
});
